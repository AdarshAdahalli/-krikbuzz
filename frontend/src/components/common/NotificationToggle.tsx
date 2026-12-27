import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import { apiClient } from '../../services/apiClient';

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return buffer;
}

type PushUiState = 'checking' | 'unsupported' | 'denied' | 'disabled' | 'enabled' | 'busy';

interface NotificationToggleProps {
  matchId: string;
}

export function NotificationToggle({ matchId }: NotificationToggleProps) {
  const [state, setState] = useState<PushUiState>('checking');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function inspectSupport() {
      if (
        typeof window === 'undefined' ||
        !('Notification' in window) ||
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
      ) {
        if (active) setState('unsupported');
        return;
      }

      if (Notification.permission === 'denied') {
        if (active) setState('denied');
        return;
      }

      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const existingSub = reg ? await reg.pushManager.getSubscription() : null;
        if (existingSub) {
          const statusRes = await apiClient
            .get<{ subscribed: boolean }>(
              `/notifications/status?endpoint=${encodeURIComponent(existingSub.endpoint)}`,
            )
            .catch(() => ({ data: { subscribed: true } }));
          if (active) setState(statusRes.data.subscribed ? 'enabled' : 'disabled');
          return;
        }
        if (active) setState('disabled');
      } catch {
        if (active) setState('disabled');
      }
    }
    void inspectSupport();
    return () => {
      active = false;
    };
  }, [matchId]);

  async function handleToggle() {
    if (state === 'busy' || state === 'unsupported' || state === 'denied') {
      return;
    }
    if (!navigator.onLine) {
      setFeedback('Connect to the internet to update wicket alerts.');
      return;
    }

    setFeedback(null);
    const wasEnabled = state === 'enabled';
    setState('busy');

    try {
      const reg = await navigator.serviceWorker.ready;
      if (wasEnabled) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await apiClient.delete('/notifications/unsubscribe', {
            data: { endpoint: sub.endpoint },
          });
          await sub.unsubscribe();
        }
        setState('disabled');
        setFeedback('Wicket alerts turned off.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'denied' : 'disabled');
        setFeedback(
          permission === 'denied'
            ? 'Notifications are blocked in your browser settings.'
            : 'Notification permission was dismissed.',
        );
        return;
      }

      const keyRes = await apiClient.get<{ enabled: boolean; publicKey: string | null }>(
        '/notifications/vapid-public-key',
      );
      if (!keyRes.data.enabled || !keyRes.data.publicKey) {
        setState('disabled');
        setFeedback('Push notifications are not configured on this server.');
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey),
      });

      const json = sub.toJSON();
      await apiClient.post('/notifications/subscribe', {
        matchId,
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys?.p256dh ?? '',
            auth: json.keys?.auth ?? '',
          },
        },
      });
      setState('enabled');
      setFeedback('Wicket alerts enabled.');
    } catch {
      setState(wasEnabled ? 'enabled' : 'disabled');
      setFeedback('Could not update push notifications right now.');
    }
  }

  if (state === 'checking') {
    return null;
  }

  const label =
    state === 'enabled'
      ? 'Alerts On'
      : state === 'denied'
        ? 'Alerts Blocked'
        : state === 'unsupported'
          ? 'No Push'
          : state === 'busy'
            ? 'Updating…'
            : 'Wicket Alerts';

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void handleToggle()}
        disabled={state === 'busy' || state === 'unsupported' || state === 'denied'}
        aria-pressed={state === 'enabled'}
        aria-label={
          state === 'enabled'
            ? 'Disable wicket push notifications'
            : state === 'denied'
              ? 'Wicket notifications blocked by browser'
              : state === 'unsupported'
                ? 'Push notifications unsupported in this browser'
                : 'Enable wicket push notifications'
        }
        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
          state === 'enabled'
            ? 'border-[#20D995]/50 bg-[#20D995]/15 text-[#20D995] hover:bg-[#20D995]/20'
            : 'border-[#26364D] bg-[#0F192B] text-[#94A3B8] hover:border-[#20D995]/40 hover:text-[#F8FAFC]'
        } disabled:cursor-not-allowed disabled:opacity-55`}
      >
        {state === 'busy' ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : state === 'enabled' ? (
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{label}</span>
      </button>
      {feedback && (
        <span className="text-[11px] text-[#94A3B8]" role="status">
          {feedback}
        </span>
      )}
    </div>
  );
}
