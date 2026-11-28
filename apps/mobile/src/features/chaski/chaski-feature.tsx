import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useState } from 'react'
import { Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiPageHeader as PageHeader } from '@/features/shell/ui/shell-ui-page-header'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'

import { api, type PactDetail } from './api'
import { chaskiConfig } from './config'
import { captureFieldEvidence } from './evidence'
import { signWithMwa } from './mwa'
import { hasPollar, PollarPanel } from './pollar-panel'
import { usePactRealtime } from './realtime'
import { solanaPayUrl } from './solana-pay'
import { playBase64Mp3, useVoice } from './voice'

/** USDC en Devnet (6 decimales): 10000 = 0,01 USDC. */
const DEVNET_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'

export function ChaskiFeature() {
  const wallet = useMobileWallet()
  const voice = useVoice()
  const [pactId, setPactId] = useState('')
  const [criteria, setCriteria] = useState('La entrega se publicó en la URL de evidencia')
  const [sourceUrl, setSourceUrl] = useState('https://example.com/demo-target')
  const [amount, setAmount] = useState('10000')
  const [worker, setWorker] = useState(chaskiConfig.programId)
  const [days, setDays] = useState('1')
  const [initial, setInitial] = useState<PactDetail | null>(null)
  const [message, setMessage] = useState('Conecta MWA y crea tu primer pacto.')
  const [busy, setBusy] = useState(false)
  const { pact, evidence, realtimeEnabled } = usePactRealtime(pactId, initial)

  async function run(label: string, action: () => Promise<void>) {
    setBusy(true)
    setMessage(label)
    try {
      await action()
    } catch (error) {
      setMessage(`Error: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const createPact = () =>
    run('Preparando pacto y solicitando firma MWA…', async () => {
      if (!wallet.account) throw new Error('Conecta primero tu wallet MWA')
      const id = `p-${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`
      const prepared = await api.prepare({
        pactId: id,
        creator: wallet.account.address,
        worker: worker.trim(),
        mint: DEVNET_USDC,
        amount: Number(amount),
        deadline: Math.floor(Date.now() / 1000) + Number(days) * 86_400,
        criteria: { description: criteria.trim(), transcript: voice.transcript || null },
        sourceUrl: sourceUrl.trim(),
        transcript: voice.transcript,
      })
      const signed = await signWithMwa(prepared.transaction, wallet.signTransactions)
      const result = await api.submit(id, signed)
      setPactId(id)
      setMessage(`Pacto ${id} creado · tx ${result.signature}`)
    })

  const loadPact = () =>
    run('Consultando pacto…', async () => {
      if (!pactId.trim()) throw new Error('Escribe un pactId')
      const detail = await api.getPact(pactId.trim())
      setInitial(detail)
      setMessage(`Pacto ${pactId} · estado ${detail.pact.status}`)
    })

  const auditPact = () =>
    run('Firecrawl → Gemini → firma del verifier → TTS…', async () => {
      if (!pactId.trim()) throw new Error('Crea o carga un pacto antes de auditar')
      const result = await api.audit(pactId.trim(), sourceUrl.trim(), true)
      setMessage(`${result.verdict.toUpperCase()} · hash ${result.evidenceHash}`)
      if (result.audioBase64) await playBase64Mp3(result.audioBase64)
      setInitial(await api.getPact(pactId.trim()))
    })

  const refundPact = () =>
    run('Preparando reembolso y solicitando firma MWA…', async () => {
      if (!pactId.trim()) throw new Error('Escribe un pactId')
      const prepared = await api.prepareRefund(pactId.trim())
      const signed = await signWithMwa(prepared.transaction, wallet.signTransactions)
      const result = await api.submit(pactId.trim(), signed)
      setInitial(await api.getPact(pactId.trim()))
      setMessage(`Reembolso enviado · tx ${result.signature}`)
    })

  const captureEvidence = () =>
    run('Tomando foto y GPS reales…', async () => {
      if (!pactId.trim()) throw new Error('Crea o carga un pacto antes')

      const saved = await captureFieldEvidence(pactId.trim())
      setMessage(`Evidencia de campo guardada: ${saved.path ?? saved.url ?? 'ok'}`)
    })

  const payUrl = solanaPayUrl({
    amount,
    label: 'Chaski',
    message: pactId ? `Pacto ${pactId}` : 'Pago de pacto',
  })

  return (
    <ShellUiPage>
      <PageHeader
        title="PactoVoice"
        description="Escrow agéntico en Solana Devnet: voz, evidencia auditada y custodia programable."
      />

      <View style={styles.card}>
        <Text style={styles.label}>Wallet MWA</Text>
        {wallet.account ? (
          <Text style={styles.value}>{wallet.account.address}</Text>
        ) : (
          <WalletUiConnectButton connect={wallet.connect}>Conectar Phantom / Solflare / Fake Wallet</WalletUiConnectButton>
        )}
        <Text style={styles.hint}>Realtime {realtimeEnabled ? 'activo (Supabase)' : 'no configurado'}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Nuevo pacto</Text>
        <Field label="Criterios (se hashean en la PDA)" value={criteria} onChange={setCriteria} multiline />
        <Field label="URL de evidencia" value={sourceUrl} onChange={setSourceUrl} />
        <Field label="Monto en unidades base de USDC" value={amount} onChange={setAmount} />
        <Field label="Beneficiario (worker)" value={worker} onChange={setWorker} />
        <Field label="Vigencia (días)" value={days} onChange={setDays} />
        <Text style={styles.hint}>Program ID: {chaskiConfig.programId}</Text>
        <Action disabled={busy || !wallet.account} label="Crear y firmar con MWA" onPress={createPact} />
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Voz (ElevenLabs)</Text>
        <Action disabled={busy || voice.busy} label="Grabar criterio" onPress={() => void voice.start()} />
        <Action
          disabled={busy || voice.busy}
          label="Transcribir y usar como criteria"
          onPress={() => void voice.stopAndTranscribe()}
        />
        <Action disabled={busy} label="Escuchar criterio en español" onPress={() => void voice.speak(criteria)} />
        {voice.transcript ? <Text style={styles.value}>“{voice.transcript}”</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Pacto activo</Text>
        <Field label="Pact ID" value={pactId} onChange={setPactId} />
        <View style={styles.row}>
          <Action disabled={busy} label="Consultar" onPress={loadPact} />
          <Action disabled={busy || !pactId} label="Auditar y liberar" onPress={auditPact} />
        </View>
        <View style={styles.row}>
          <Action disabled={busy || !pactId} label="Foto + GPS" onPress={captureEvidence} />
          <Action disabled={busy || !pactId} label="Refund tras deadline" onPress={refundPact} />
        </View>
      </View>

      {hasPollar ? (
        <View style={styles.card}>
          <Text style={styles.section}>Pollar · dual auth y pagos</Text>
          <PollarPanel amount={amount} />
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.section}>Solana Pay</Text>
        {payUrl ? (
          <>
            <View style={styles.qr}>
              <QRCode value={payUrl} size={168} />
            </View>
            <Text style={styles.hint}>{payUrl}</Text>
            <Action
              label="Abrir en wallet"
              onPress={() => void Linking.openURL(payUrl).catch(() => setMessage('No hay wallet que maneje solana:'))}
            />
          </>
        ) : (
          <Text style={styles.hint}>Configura EXPO_PUBLIC_SOLANA_PAY_RECIPIENT para generar el QR.</Text>
        )}
      </View>

      {pact ? (
        <View style={styles.card}>
          <Text style={styles.section}>Estado on-chain</Text>
          <Text style={styles.value}>{pact.id} · {pact.status} · {pact.audit_verdict ?? 'sin veredicto'}</Text>
          <Text style={styles.hint}>PDA {pact.pda}</Text>
          <Text style={styles.hint}>Hash {pact.evidence_hash ?? '—'}</Text>
          <Text style={styles.hint}>Tx {pact.signature ?? '—'}</Text>
          {evidence.map((item, index) => (
            <Text key={`${item.source_url ?? 'ev'}-${index}`} style={styles.hint}>
              {item.verdict ?? 'evidence'} · {item.snapshot_sha256 ?? '—'}
            </Text>
          ))}
        </View>
      ) : null}

      <ScrollView style={styles.log} nestedScrollEnabled>
        <Text style={styles.value}>{message}</Text>
      </ScrollView>
    </ShellUiPage>
  )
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

function Action({
  label,
  onPress,
  disabled,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  return (
    <TouchableOpacity disabled={disabled} style={[styles.action, disabled ? styles.actionDisabled : null]} onPress={onPress}>
      <Text style={styles.actionText}>{label}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  action: { backgroundColor: '#143b2c', borderRadius: 10, marginTop: 8, paddingHorizontal: 12, paddingVertical: 11 },
  actionDisabled: { opacity: 0.45 },
  actionText: { color: '#e7f4ef', fontWeight: '600', textAlign: 'center' },
  card: { backgroundColor: 'rgba(20,59,44,0.08)', borderRadius: 14, gap: 6, padding: 14 },
  field: { gap: 4, marginTop: 6 },
  hint: { color: '#91aaa2', fontSize: 12 },
  input: {
    backgroundColor: 'rgba(127,127,127,0.12)',
    borderRadius: 8,
    color: '#d8ede4',
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  inputMultiline: { minHeight: 72, textAlignVertical: 'top' },
  label: { color: '#91aaa2', fontSize: 12, fontWeight: '600' },
  log: { maxHeight: 90 },
  qr: { alignItems: 'center', paddingVertical: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  section: { color: '#4ade9b', fontSize: 16, fontWeight: '700' },
  value: { color: '#d8ede4', fontSize: 13 },
})
