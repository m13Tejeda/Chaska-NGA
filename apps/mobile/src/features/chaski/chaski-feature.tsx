import { useState } from 'react'
import { Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

// Integraciones unificadas en `services/`: solana/MWA, pollar, elevenlabs, supabase y seeker.
// Los módulos antiguos (mwa.ts, voice.ts, ...) quedan como re-exports de compatibilidad.
// Un proveedor = un módulo: esta pantalla no importa SDKs de terceros directamente.
// La lógica de cada sponsor se mantiene en un único archivo canónico.

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiPageHeader as PageHeader } from '@/features/shell/ui/shell-ui-page-header'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'

import { api, type PactDetail, type ParsedVoicePact } from './api'
import { chaskiConfig } from './config'
import { captureFieldEvidence } from './evidence'
import { SolanaPayQrScanner } from './qr-scanner'
import { useVoice, playBase64Mp3 } from './services/elevenlabs'
import { hasPollar, PollarPanel } from './services/pollar'
import { usePactRealtime } from './services/supabase'
import { signWithMwa, solanaPayUrl, parseSolanaPayUri, type Address, type ParsedSolanaPay } from './services/solana'
import { useHasSeekerGenesisToken, SEEKER_BADGE_LABEL } from './services/seeker'
import { useMobileWallet } from './services/solana'

type MobileRole = 'client' | 'freelancer' | 'receipt'

const DEFAULT_DEMO_WORKER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const DEFAULT_DEMO_WEB = `${chaskiConfig.apiUrl.replace(':3001', ':3000')}/demo-target`

export function ChaskiFeature() {
  const wallet = useMobileWallet()
  const voice = useVoice()
  const [role, setRole] = useState<MobileRole>('client')
  const [showTech, setShowTech] = useState(false)
  const [pactId, setPactId] = useState('demo-pacto')
  const [title, setTitle] = useState('Diseño de Página Web — Estudio Norte')
  const [criteria, setCriteria] = useState(
    'Sección de precios visible con planes y montos\nBotón directo de contacto por WhatsApp disponible',
  )
  const [sourceUrl, setSourceUrl] = useState(DEFAULT_DEMO_WEB)
  const [usdcAmount, setUsdcAmount] = useState('120')
  const [worker, setWorker] = useState(DEFAULT_DEMO_WORKER)
  const [days, setDays] = useState('2')
  const [vaultAddress, setVaultAddress] = useState<string | null>(null)
  const [initial, setInitial] = useState<PactDetail | null>(null)
  const [message, setMessage] = useState('Elige tu rol arriba: ¿Vas a contratar o vas a entregar un trabajo?')
  const [busy, setBusy] = useState(false)
  const [scannerVisible, setScannerVisible] = useState(false)
  const [scannedPay, setScannedPay] = useState<ParsedSolanaPay | null>(null)
  const { pact, evidence, snapshotUrl, realtimeEnabled } = usePactRealtime(pactId, initial)

  const baseUnits = Math.max(1, Math.round((Number(usdcAmount) || 0) * 1_000_000))

  async function run(label: string, action: () => Promise<void>) {
    setBusy(true)
    setMessage(label)
    try {
      await action()
    } catch (error) {
      setMessage(`Aviso: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  function applyParsedPact(parsed: ParsedVoicePact) {
    if (parsed.title) setTitle(parsed.title)
    if (parsed.amount_usdc > 0) setUsdcAmount(String(parsed.amount_usdc))
    if (parsed.target_url) setSourceUrl(parsed.target_url)
    if (parsed.deadline_hours > 0) setDays(String(Math.max(1, Math.ceil(parsed.deadline_hours / 24))))
    if (parsed.checklist.length > 0) setCriteria(parsed.checklist.join('\n'))
  }

  const parseFromAudio = () =>
    run('Escuchando tu voz y armando las condiciones del trato con IA…', async () => {
      const parsed = await voice.stopAndParsePact()
      applyParsedPact(parsed)
      setMessage(`¡Listo! Se armaron ${parsed.checklist.length} condiciones claras a partir de tu voz.`)
    })

  const parseFromTypedText = () =>
    run('Convirtiendo tu texto en puntos claros de revisión…', async () => {
      const parsed = await api.parseTextPact(`${title}. Monto ${usdcAmount} USDC en ${sourceUrl}. ${criteria}`)
      applyParsedPact(parsed)
      setMessage(`Condiciones listas (${parsed.checklist.length} puntos).`)
    })

  const createPact = () =>
    run('Guardando el dinero en la Bóveda Segura…', async () => {
      if (!wallet.account) throw new Error('Conecta primero tu cuenta arriba')
      const id = `trato-${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 90)}`.slice(0, 32)
      const checklist = criteria
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)

      const prepared = await api.prepare({
        pactId: id,
        title: title.trim() || `Acuerdo ${id}`,
        creator: wallet.account.address,
        worker: worker.trim(),
        mint: chaskiConfig.usdcMint,
        amount: baseUnits,
        amountUsdc: Number(usdcAmount) || 0,
        deadline: Math.floor(Date.now() / 1000) + Math.max(1, Math.round((Number(days) || 1) * 86_400)),
        criteria: {
          title: title.trim(),
          description: criteria.trim(),
          checklist,
          transcript: voice.transcript || null,
        },
        sourceUrl: sourceUrl.trim(),
        transcript: voice.transcript,
      })
      setVaultAddress(prepared.vault)
      const signed = await signWithMwa(prepared.transaction, wallet.signTransactions)
      const result = await api.submit(id, signed)
      setPactId(id)
      setInitial(await api.getPact(id))
      setRole('freelancer')
      setMessage(
        `🔒 ¡Acuerdo ${id} creado! Tus $${usdcAmount} USD están protegidos. Tx: ${result.signature.slice(0, 10)}…`,
      )
    })

  const loadPact = () =>
    run('Buscando información del acuerdo…', async () => {
      if (!pactId.trim()) throw new Error('Escribe el código del acuerdo')
      const detail = await api.getPact(pactId.trim())
      setInitial(detail)
      setMessage(`Acuerdo ${pactId}: estado ${detail.pact.status}`)
    })

  const auditPact = () =>
    run('El Árbitro IA está revisando la entrega para liberar el pago…', async () => {
      if (!pactId.trim()) throw new Error('Ingresa el código del acuerdo antes de revisar')
      const result = await api.audit(pactId.trim(), sourceUrl.trim(), true)
      setMessage(
        result.verdict === 'approved'
          ? `🎉 ¡APROBADO Y PAGADO! ${result.rationale}`
          : `⏸️ PAGO EN PAUSA: ${result.rationale}`,
      )
      if (result.audioBase64) await playBase64Mp3(result.audioBase64)
      setInitial(await api.getPact(pactId.trim()))
    })

  const captureEvidence = () =>
    run('Tomando foto del trabajo en vivo + ubicación GPS…', async () => {
      if (!pactId.trim()) throw new Error('Ingresa el código del acuerdo antes')
      const saved = await captureFieldEvidence(pactId.trim(), true)
      if (saved.audioBase64) await playBase64Mp3(saved.audioBase64)
      setInitial(await api.getPact(pactId.trim()))
      setMessage(
        saved.approved !== undefined
          ? `${saved.approved ? '🎉 Trabajo presencial aprobado' : '⏸️ Evidencia observada'}: ${saved.reasoning ?? ''}`
          : 'Foto y ubicación guardadas correctamente.',
      )
    })

  const disputePact = () =>
    run('Solicitando revisión humana / disputa…', async () => {
      if (!wallet.account) throw new Error('Conecta tu cuenta arriba')
      if (!pactId.trim()) throw new Error('Escribe el código del acuerdo')
      const prepared = await api.prepareDispute(pactId.trim(), wallet.account.address)
      const signed = await signWithMwa(prepared.transaction, wallet.signTransactions)
      await api.submit(pactId.trim(), signed)
      setInitial(await api.getPact(pactId.trim()))
      setMessage('⚖️ Acuerdo puesto en revisión; el dinero queda congelado de forma segura.')
    })

  const refundPact = () =>
    run('Recuperando dinero por plazo vencido…', async () => {
      if (!wallet.account) throw new Error('Conecta tu cuenta arriba')
      if (!pactId.trim()) throw new Error('Escribe el código del acuerdo')
      const prepared = await api.prepareRefund(pactId.trim())
      const signed = await signWithMwa(prepared.transaction, wallet.signTransactions)
      await api.submit(pactId.trim(), signed)
      setInitial(await api.getPact(pactId.trim()))
      setMessage('↩️ Tu dinero fue devuelto a tu cuenta.')
    })

  const handleSolanaPayScan = (uri: string) => {
    try {
      const parsed = parseSolanaPayUri(uri)
      setScannedPay(parsed)
      if (parsed.pactId) setPactId(parsed.pactId)
      setMessage(`Código QR leído correctamente`)
    } catch (error) {
      setMessage(`QR no válido: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const payUrl = solanaPayUrl({
    amount: String(baseUnits),
    label: 'Chaski',
    message: pactId ? `Acuerdo ${pactId}` : 'Pago protegido',
  })

  return (
    <ShellUiPage>
      <PageHeader
        title="Chaski · Pagos Protegidos"
        description="Guarda el pago en una bóveda segura; el Árbitro IA revisa el trabajo y libera el dinero en 1 segundo."
      />

      {/* SELECTOR DE ROL CLARO */}
      <View style={styles.card}>
        <Text style={styles.label}>¿QUIÉN ERES EN ESTE TRATO?</Text>
        <View style={styles.row}>
          <RoleButton
            active={role === 'client'}
            label="👤 Soy Cliente"
            sub="Quiero contratar"
            onPress={() => setRole('client')}
          />
          <RoleButton
            active={role === 'freelancer'}
            label="👩‍💻 Freelancer"
            sub="Entregar y cobrar"
            onPress={() => setRole('freelancer')}
          />
          <RoleButton
            active={role === 'receipt'}
            label="🧾 Recibo / QR"
            sub="Estado del pago"
            onPress={() => setRole('receipt')}
          />
        </View>
      </View>

      {/* CUENTA / ACCESO DUAL */}
      <View style={styles.card}>
        <Text style={styles.section}>Tu Cuenta de Pagos</Text>
        {wallet.account ? (
          <>
            <Text style={styles.value}>Cuenta conectada: {wallet.account.address.slice(0, 8)}…</Text>
            <SeekerBadge address={wallet.account.address} />
          </>
        ) : (
          <WalletUiConnectButton connect={wallet.connect}>
            Conectar Billetera Móvil (Solana / Seeker)
          </WalletUiConnectButton>
        )}
        {hasPollar ? (
          <PollarPanel
            amount={String(baseUnits)}
            vaultAddress={vaultAddress}
            onSelectWorker={(addr) => {
              setWorker(addr)
              setMessage(`Cuenta del freelancer actualizada con Pollar`)
            }}
          />
        ) : null}
        <Text style={styles.hint}>Sincronización en vivo: {realtimeEnabled ? 'Activa' : 'Lista'}</Text>
      </View>

      {/* VISTA 1: CLIENTE (CONTRATAR) */}
      {role === 'client' ? (
        <>
          <View style={styles.card}>
            <Text style={styles.section}>Paso 1: Cuenta por voz qué trabajo necesitas</Text>
            <Text style={styles.hint}>
              Habla normal (ej: “Pago 120 dólares si entrega mi web con precios y botón de WhatsApp en 2 días”).
            </Text>
            <View style={styles.row}>
              <Action disabled={busy || voice.busy} label="🎙️ 1. Grabar audio" onPress={() => void voice.start()} />
              <Action disabled={busy || voice.busy} label="✨ 2. Armar trato con IA" onPress={parseFromAudio} />
            </View>
            <View style={styles.row}>
              <Action disabled={busy} label="Mejorar texto con IA" onPress={parseFromTypedText} />
              <Action disabled={busy} label="🔊 Escuchar resumen" onPress={() => void voice.speak(criteria)} />
            </View>
            {voice.transcript ? <Text style={styles.value}>Dijiste: “{voice.transcript}”</Text> : null}
          </View>

          <View style={styles.card}>
            <Text style={styles.section}>Paso 2: Proteger el dinero en la Bóveda</Text>
            <Field label="¿Qué trabajo vas a contratar?" value={title} onChange={setTitle} />
            <Field label="¿Cuánto dinero dejarás guardado? (USD)" value={usdcAmount} onChange={setUsdcAmount} />
            <Field
              label="¿Qué debe cumplir para cobrar? (1 condición por línea)"
              value={criteria}
              onChange={setCriteria}
              multiline
            />
            <Field label="Link donde entregará el trabajo" value={sourceUrl} onChange={setSourceUrl} />
            <Field label="Cuenta de quien hará el trabajo (Freelancer)" value={worker} onChange={setWorker} />
            <Field label="Plazo máximo (días)" value={days} onChange={setDays} />
            <Action
              disabled={busy || !wallet.account}
              label={`🔒 Guardar $${usdcAmount} USD en Bóveda Segura`}
              onPress={createPact}
            />
            <Action
              disabled={busy || !pactId}
              label="↩️ Si venció el plazo sin entrega: Recuperar mi dinero"
              onPress={refundPact}
            />
          </View>
        </>
      ) : null}

      {/* VISTA 2: FREELANCER (ENTREGAR Y COBRAR) */}
      {role === 'freelancer' ? (
        <View style={styles.card}>
          <Text style={styles.section}>Entregar trabajo y cobrar tu pago</Text>
          <Text style={styles.hint}>
            El Árbitro IA entrará al link o revisará tu foto con GPS. Si cumpliste todo lo acordado, te deposita al
            instante; si falta algo, te avisa por voz qué corregir.
          </Text>
          <Field label="Código del acuerdo" value={pactId} onChange={setPactId} />
          <Field label="Link de tu entrega terminada" value={sourceUrl} onChange={setSourceUrl} />
          <Action
            disabled={busy || !pactId}
            label="🤖 Ya entregué mi web — Revisar y Cobrar ahora"
            onPress={auditPact}
          />
          <Action
            disabled={busy || !pactId}
            label="📷 Trabajo presencial — Tomar Foto + GPS y Cobrar"
            onPress={captureEvidence}
          />
          <View style={styles.row}>
            <Action disabled={busy} label="Ver estado actual" onPress={loadPact} />
            <Action disabled={busy || !pactId} label="⚖️ Pedir ayuda / Disputa" onPress={disputePact} />
          </View>
        </View>
      ) : null}

      {/* VISTA 3: RECIBO Y CÓDIGO QR */}
      {role === 'receipt' ? (
        <View style={styles.card}>
          <Text style={styles.section}>Comprobante y Cobro por QR</Text>
          <Field label="Código del acuerdo a consultar" value={pactId} onChange={setPactId} />
          <Action disabled={busy} label="🔍 Consultar estado del dinero" onPress={loadPact} />

          {payUrl ? (
            <View style={styles.qr}>
              <QRCode value={payUrl} size={160} />
            </View>
          ) : null}
          <Action label="📷 Escanear QR de un cliente o freelancer" onPress={() => setScannerVisible(true)} />
          {scannedPay ? (
            <View style={styles.scanned}>
              <Text style={styles.value}>Cuenta leída: {scannedPay.recipient}</Text>
              <Action
                label="Usar como cuenta del Freelancer"
                onPress={() => {
                  setWorker(scannedPay.recipient)
                  setRole('client')
                }}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* RESUMEN CLARO DEL ACUERDO ACTIVO */}
      {pact ? (
        <View style={styles.card}>
          <Text style={styles.section}>Estado del Dinero ({pact.id})</Text>
          <Text style={styles.value}>
            {pact.status === 'released'
              ? `✅ PAGADO AL FREELANCER (${pact.amount})`
              : pact.status === 'rejected'
                ? `⏸️ FALTA CORREGIR ENTREGA (${pact.amount} siguen seguros)`
                : `🔒 ${pact.amount} GUARDADOS EN BÓVEDA`}
          </Text>
          {evidence[0]?.rationale ? <Text style={styles.hint}>Árbitro IA: {evidence[0].rationale}</Text> : null}

          <TouchableOpacity onPress={() => setShowTech((v) => !v)}>
            <Text style={styles.link}>
              {showTech ? 'Ocultar prueba Blockchain ▲' : 'Ver prueba técnica Blockchain (Avanzado) ▼'}
            </Text>
          </TouchableOpacity>

          {showTech ? (
            <View style={{ marginTop: 6, gap: 3 }}>
              <Text style={styles.hint}>PDA: {pact.pda}</Text>
              <Text style={styles.hint}>SHA-256: {pact.evidence_hash ?? '—'}</Text>
              <Text style={styles.hint}>Tx: {pact.signature ?? '—'}</Text>
              {snapshotUrl ? (
                <TouchableOpacity onPress={() => void Linking.openURL(snapshotUrl)}>
                  <Text style={styles.link}>Abrir archivo de evidencia firmada →</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <ScrollView style={styles.log} nestedScrollEnabled>
        <Text style={styles.value}>{message}</Text>
      </ScrollView>

      <SolanaPayQrScanner
        onClose={() => setScannerVisible(false)}
        onScan={handleSolanaPayScan}
        visible={scannerVisible}
      />
    </ShellUiPage>
  )
}

function RoleButton({
  label,
  sub,
  active,
  onPress,
}: {
  label: string
  sub: string
  active: boolean
  onPress: () => void
}) {
  return (
    <TouchableOpacity style={[styles.roleBtn, active ? styles.roleBtnActive : null]} onPress={onPress}>
      <Text style={styles.roleTitle}>{label}</Text>
      <Text style={styles.roleSub}>{sub}</Text>
    </TouchableOpacity>
  )
}

function SeekerBadge({ address }: { address: Address }) {
  const { data: isSeekerVerified } = useHasSeekerGenesisToken(address)
  return isSeekerVerified ? <Text style={styles.badge}>{SEEKER_BADGE_LABEL}</Text> : null
}

function Field({
  label,
  value,
  onChange,
  multiline,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  multiline?: boolean
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, multiline ? styles.inputMultiline : null]}
        value={value}
        onChangeText={onChange}
        multiline={multiline}
        placeholderTextColor="#91aaa2"
      />
    </View>
  )
}

function Action({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <TouchableOpacity
      disabled={disabled}
      style={[styles.action, disabled ? styles.actionDisabled : null]}
      onPress={onPress}
    >
      <Text style={styles.actionText}>{label}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  action: {
    backgroundColor: '#143b2c',
    borderRadius: 10,
    flexGrow: 1,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  actionDisabled: { opacity: 0.45 },
  actionText: { color: '#e7f4ef', fontWeight: '700', textAlign: 'center' },
  badge: { alignSelf: 'flex-start', color: '#4ade9b', fontSize: 12, fontWeight: '700', marginTop: 4 },
  card: { backgroundColor: 'rgba(20,59,44,0.12)', borderRadius: 14, gap: 6, padding: 14 },
  field: { gap: 4, marginTop: 6 },
  hint: { color: '#91aaa2', fontSize: 12.5 },
  input: {
    backgroundColor: 'rgba(127,127,127,0.14)',
    borderRadius: 8,
    color: '#d8ede4',
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  inputMultiline: { minHeight: 72, textAlignVertical: 'top' },
  label: { color: '#91aaa2', fontSize: 12, fontWeight: '700' },
  link: { color: '#4ade9b', fontSize: 13, marginTop: 8, textDecorationLine: 'underline' },
  log: { maxHeight: 90 },
  qr: { alignItems: 'center', paddingVertical: 12 },
  roleBtn: {
    backgroundColor: 'rgba(127,127,127,0.1)',
    borderColor: 'rgba(127,127,127,0.25)',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    minWidth: 96,
    padding: 10,
  },
  roleBtnActive: {
    backgroundColor: '#143b2c',
    borderColor: '#4ade9b',
  },
  roleSub: { color: '#91aaa2', fontSize: 11, marginTop: 2 },
  roleTitle: { color: '#f0faf6', fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  scanned: {
    borderColor: 'rgba(74,222,155,0.4)',
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
    marginTop: 10,
    padding: 10,
  },
  section: { color: '#4ade9b', fontSize: 16, fontWeight: '700' },
  value: { color: '#f0faf6', fontSize: 13.5, fontWeight: '600' },
})
