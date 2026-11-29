import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera'
import { useRef, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'

type SolanaPayQrScannerProps = {
  visible: boolean
  onClose: () => void
  onScan: (uri: string) => void
}

/**
 * Escáner QR nativo (expo-camera, API del SDK 58). `expo-barcode-scanner` ya no
 * es compatible con este SDK y no se usa ningún WebView.
 */
export function SolanaPayQrScanner({ visible, onClose, onScan }: SolanaPayQrScannerProps) {
  const [permission, requestPermission] = useCameraPermissions()
  const [lastUri, setLastUri] = useState<string | null>(null)
  const handled = useRef(false)

  function close() {
    handled.current = false
    setLastUri(null)
    onClose()
  }

  function handleBarcode(result: BarcodeScanningResult) {
    if (handled.current) return
    handled.current = true
    setLastUri(result.data)
    onScan(result.data)
  }

  return (
    <Modal animationType="slide" onRequestClose={close} visible={visible}>
      <View style={styles.container}>
        <Text style={styles.title}>Escanear QR Solana Pay</Text>
        <Text style={styles.hint}>Apunta la cámara a un código QR con un URI solana:</Text>

        {!permission ? <Text style={styles.hint}>Solicitando permiso de cámara…</Text> : null}
        {permission && !permission.granted ? (
          <Pressable style={styles.button} onPress={() => void requestPermission()}>
            <Text style={styles.buttonText}>Activar cámara</Text>
          </Pressable>
        ) : null}
        {permission?.granted ? (
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            facing="back"
            onBarcodeScanned={handleBarcode}
            style={styles.camera}
          />
        ) : null}

        {lastUri ? <Text style={styles.result}>{lastUri}</Text> : null}

        <Pressable style={styles.button} onPress={close}>
          <Text style={styles.buttonText}>Cerrar</Text>
        </Pressable>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  button: { backgroundColor: '#143b2c', borderRadius: 10, marginTop: 12, paddingHorizontal: 14, paddingVertical: 12 },
  buttonText: { color: '#e7f4ef', fontWeight: '600', textAlign: 'center' },
  camera: { borderRadius: 12, height: 300, marginTop: 14, width: '100%' },
  container: { backgroundColor: '#0b1f18', flex: 1, padding: 18 },
  hint: { color: '#91aaa2', fontSize: 13, marginTop: 6 },
  result: { color: '#4ade9b', fontSize: 13, marginTop: 12 },
  title: { color: '#e7f4ef', fontSize: 18, fontWeight: '700' },
})
