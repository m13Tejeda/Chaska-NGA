import {
  AudioModule,
  RecordingPresets,
  createAudioPlayer,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio'
import * as FileSystem from 'expo-file-system'
import { useCallback, useState } from 'react'

import { api } from './api'

/** STT/TTS reales de ElevenLabs a través de apps/api; nunca speechSynthesis. */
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
      const text = await api.transcribe(uri, 'pacto.m4a', 'audio/mp4')
      setTranscript(text)
      return text
    } finally {
      setBusy(false)
    }
  }, [recorder])

  const speak = useCallback(async (text: string) => {
    if (!text.trim()) return
    const response = await fetch(api.speakUrl(text), { method: 'POST' })
    if (!response.ok) throw new Error(`TTS ${response.status}`)
    const base64 = await response.text()
    const path = `${FileSystem.cacheDirectory}chaski-tts-${Date.now()}.mp3`
    await FileSystem.writeAsStringAsync(path, base64.replace(/^"|"$/g, ''), {
      encoding: FileSystem.EncodingType.Base64,
    })
    const player = createAudioPlayer({ uri: path })
    player.play()
  }, [])

  return { recorder, transcript, busy, start, stopAndTranscribe, speak }
}
