import * as FileSystem from 'expo-file-system/legacy'
import * as ImagePicker from 'expo-image-picker'
import * as Location from 'expo-location'

import { api } from './api'

/** Foto + GPS reales, tomadas desde la cámara nativa (incluye detección anti-spoofing Location.mocked). */
export async function captureFieldEvidence(pactId: string, verifyOnChain = true) {
  const camera = await ImagePicker.requestCameraPermissionsAsync()
  if (!camera.granted) throw new Error('Permiso de cámara denegado')
  const photo = await ImagePicker.launchCameraAsync({
    quality: 0.7,
    base64: true,
    allowsEditing: false,
  })
  if (photo.canceled || !photo.assets[0]?.base64) throw new Error('No se capturó la foto')

  const gps = await Location.requestForegroundPermissionsAsync()
  if (!gps.granted) throw new Error('Permiso de ubicación denegado')
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
  const { uri } = photo.assets[0]
  const photoBase64 =
    photo.assets[0].base64 ??
    (await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    }))

  return api.saveFieldEvidence(pactId, {
    photoBase64,
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    isMockedLocation: Boolean(position.mocked),
    verify: verifyOnChain,
  })
}
