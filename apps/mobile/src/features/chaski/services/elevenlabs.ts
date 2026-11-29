// Expo SDK 58: `expo-audio` sustituye a `expo-av` (no instalar expo-av).
import { AudioModule, RecordingPresets, createAudioPlayer, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import * as FileSystem from 'expo-file-system/legacy'
import { useCallback, useState } from 'react'

import { api, type ParsedVoicePact } from '../api'

/** STT real de ElevenLabs (scribe_v2, español) a través de `POST /voice/transcribe`. */
export async function transcribe(uri: string, name = 'pacto.m4a', type = 'audio/mp4'): Promise<string> {
  return api.transcribe(uri, name, type)
}

/** TTS en español: descarga el MP3 de `/voice/speak` y lo reproduce de forma nativa. */
export async function speak(text: string): Promise<void> {
  if (!text.trim()) return
  const path = `${FileSystem.cacheDirectory}chaski-tts-${Date.now()}.mp3`
  const result = await FileSystem.downloadAsync(api.speakUrl(text), path)
  if (result.status !== 200) throw new Error(`TTS ${result.status}`)
  createAudioPlayer({ uri: result.uri }).play()
}

/**
 * Fachada única de voz: STT/TTS reales de ElevenLabs + Gemini Structured Outputs
 * a través de apps/api; nunca speechSynthesis ni WebViews.
 */
export function useVoice() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const [transcript, setTranscript] = useState('')
  const [busy, setBusy] = useState(false)

  const start = useCallback(async () => {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false })
    await AudioModule.requestRecordingPermissionsAsync()
    await recorder.prepareToRecordAsync()
    recorder.record()
  }, [recorder])

  const stopAndTranscribe = useCallback(async () => {
    setBusy(true)
    try {
      recorder.stop()
      const uri = recorder.uri
      if (!uri) throw new Error('No se grabó audio')
      const text = await transcribe(uri)
      setTranscript(text)
      return text
    } finally {
      setBusy(false)
    }
  }, [recorder])

  const stopAndParsePact = useCallback(async (): Promise<ParsedVoicePact> => {
    setBusy(true)
    try {
      recorder.stop()
      const uri = recorder.uri
      if (!uri) throw new Error('No se grabó audio')
      const parsed = await api.parseVoicePact(uri, 'pacto.m4a', 'audio/mp4')
      setTranscript(parsed.transcript)
      return parsed
    } finally {
      setBusy(false)
    }
  }, [recorder])

  return { recorder, transcript, busy, start, stopAndTranscribe, stopAndParsePact, speak }
}

/** Reproduce el MP3 que `/pacts/:id/audit` devuelve en base64. */
export async function playBase64Mp3(base64: string): Promise<void> {
  const path = `${FileSystem.cacheDirectory}chaski-audit-${Date.now()}.mp3`
  await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 })
  createAudioPlayer({ uri: path }).play()
}
