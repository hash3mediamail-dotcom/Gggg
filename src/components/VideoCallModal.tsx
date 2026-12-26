import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Phone } from 'lucide-react';
import { Avatar } from './Avatar';

export interface ActiveCallState {
  role: 'caller' | 'callee';
  peerId: string;
  peerName: string;
  peerAvatar: string;
  status: 'ringing' | 'connecting' | 'connected';
  offer?: RTCSessionDescriptionInit;
}

interface VideoCallModalProps {
  call: ActiveCallState;
  sendSignal: (event: string, payload: Record<string, unknown>) => void;
  incomingSignal: { event: string; payload: Record<string, unknown>; seq: number } | null;
  onClose: (reason?: string) => void;
}

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function VideoCallModal({
  call,
  sendSignal,
  incomingSignal,
  onClose,
}: VideoCallModalProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const [callStatus, setCallStatus] = useState<'ringing' | 'connecting' | 'connected'>(call.status);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  function cleanupMedia() {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
  }

  async function initPeerConnection() {
    const pc = new RTCPeerConnection(ICE_CONFIG);
    pcRef.current = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal('call:ice', { to: call.peerId, candidate: e.candidate.toJSON() });
      }
    };

    pc.ontrack = (e) => {
      const [stream] = e.streams;
      if (remoteVideoRef.current && stream) {
        remoteVideoRef.current.srcObject = stream;
      }
      setCallStatus('connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setCallStatus('connected');
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        cleanupMedia();
        onClose('Video call disconnected.');
      }
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    } catch {
      setErrorMsg('Please allow camera and microphone access to start a video call.');
      cleanupMedia();
      return null;
    }

    return pc;
  }

  // Caller immediately creates and sends WebRTC offer
  useEffect(() => {
    if (call.role !== 'caller') return;
    let cancelled = false;
    (async () => {
      const pc = await initPeerConnection();
      if (!pc || cancelled) return;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal('call:offer', { to: call.peerId, offer });
    })();
    return () => {
      cancelled = true;
      cleanupMedia();
    };
  }, [call.role, call.peerId]);

  // Callee cleans up on unmount
  useEffect(() => {
    if (call.role !== 'callee') return;
    return () => {
      cleanupMedia();
    };
  }, [call.role]);

  // Handle WebRTC signaling responses
  useEffect(() => {
    if (!incomingSignal) return;
    const { event, payload } = incomingSignal;
    if (String(payload.from_id || payload.to || '') !== call.peerId && event !== 'call:offline') {
      return;
    }

    (async () => {
      const pc = pcRef.current;
      if (event === 'call:answer' && pc && payload.answer) {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.answer as RTCSessionDescriptionInit));
        setCallStatus('connecting');
        for (const c of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        pendingIceRef.current = [];
      } else if (event === 'call:ice' && payload.candidate) {
        const cand = payload.candidate as RTCIceCandidateInit;
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          pendingIceRef.current.push(cand);
        }
      } else if (event === 'call:hangup') {
        cleanupMedia();
        onClose(`${call.peerName} ended the call.`);
      } else if (event === 'call:reject') {
        cleanupMedia();
        onClose(`${call.peerName} declined the video call.`);
      } else if (event === 'call:offline') {
        cleanupMedia();
        onClose(`${call.peerName} is currently offline.`);
      }
    })();
  }, [incomingSignal]);

  async function acceptIncomingCall() {
    if (!call.offer) return;
    setCallStatus('connecting');
    const pc = await initPeerConnection();
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
    for (const c of pendingIceRef.current) {
      await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    pendingIceRef.current = [];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendSignal('call:answer', { to: call.peerId, answer });
  }

  function handleHangup() {
    const isIncomingUnanswered = call.role === 'callee' && callStatus === 'ringing';
    sendSignal(isIncomingUnanswered ? 'call:reject' : 'call:hangup', { to: call.peerId });
    cleanupMedia();
    onClose();
  }

  function toggleMic() {
    const tracks = localStreamRef.current?.getAudioTracks() || [];
    tracks.forEach((t) => (t.enabled = !micOn));
    setMicOn((v) => !v);
  }

  function toggleCam() {
    const tracks = localStreamRef.current?.getVideoTracks() || [];
    tracks.forEach((t) => (t.enabled = !camOn));
    setCamOn((v) => !v);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220] text-white flex flex-col">
      {/* Remote video canvas */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`w-full h-full object-cover ${callStatus === 'connected' ? 'block' : 'hidden'}`}
        />

        {callStatus !== 'connected' && (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <Avatar name={call.peerName} src={call.peerAvatar} size="xl" />
            <h3 className="text-xl font-bold">{call.peerName}</h3>
            <p className="text-sm text-[#94A3B8]">
              {errorMsg
                ? errorMsg
                : call.role === 'callee' && callStatus === 'ringing'
                ? 'Incoming Video Call...'
                : callStatus === 'connecting'
                ? 'Connecting video...'
                : 'Calling...'}
            </p>
          </div>
        )}

        {/* Local video preview (PiP) */}
        <video
          ref={localVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute top-4 right-4 w-28 sm:w-36 aspect-[3/4] rounded-2xl object-cover bg-[#1E293B] border-2 border-white/30 shadow-lg"
        />

        {callStatus === 'connected' && (
          <div className="absolute top-4 left-4 bg-black/50 backdrop-blur px-3 py-1.5 rounded-full text-xs font-semibold">
            {call.peerName}
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="px-6 py-6 bg-[#0F172A]/95 flex items-center justify-center gap-4">
        {call.role === 'callee' && callStatus === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={handleHangup}
              className="w-14 h-14 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center"
              aria-label="Decline call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={acceptIncomingCall}
              className="w-14 h-14 rounded-full bg-[#16A34A] hover:bg-[#15803D] flex items-center justify-center"
              aria-label="Accept video call"
            >
              <Phone className="w-6 h-6" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center ${
                micOn ? 'bg-white/15 hover:bg-white/25' : 'bg-[#DC2626]'
              }`}
              aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
            >
              {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={toggleCam}
              className={`w-12 h-12 rounded-full flex items-center justify-center ${
                camOn ? 'bg-white/15 hover:bg-white/25' : 'bg-[#DC2626]'
              }`}
              aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}
            >
              {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={handleHangup}
              className="w-14 h-14 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center"
              aria-label="End video call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
