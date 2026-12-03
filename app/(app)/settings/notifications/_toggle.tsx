'use client';

import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { removePushSubscription, savePushSubscription, sendTestPush } from './actions';

type State = 'loading' | 'unsupported' | 'blocked' | 'off' | 'on';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function PushToggle({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    (async () => {
      if (!publicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        setState('unsupported');
        return;
      }
      if (Notification.permission === 'denied') {
        setState('blocked');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        // Re-save on every visit: cheap, and heals a row the server dropped.
        await savePushSubscription(sub.toJSON());
        setState('on');
      } else {
        setState('off');
      }
    })().catch(() => setState('unsupported'));
  }, [publicKey]);

  const turnOn = () =>
    start(async () => {
      setMessage(null);
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey!),
        }));
      const res = await savePushSubscription(sub.toJSON());
      if (!res.ok) {
        setMessage("Couldn't save this phone. Try again.");
        return;
      }
      setState('on');
      const { sent } = await sendTestPush();
      setMessage(sent ? 'Sent you a test pop-up.' : 'Saved, but the test pop-up did not send.');
    });

  const turnOff = () =>
    start(async () => {
      setMessage(null);
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      setState('off');
    });

  const test = () =>
    start(async () => {
      const { sent } = await sendTestPush();
      setMessage(sent ? 'Sent.' : 'Nothing sent. Try turning pop-ups off and on again.');
    });

  if (state === 'loading') return <p className="text-[13px] text-muted-foreground">Checking…</p>;
  if (state === 'unsupported')
    return (
      <p className="text-[13px] text-muted-foreground">
        Pop-ups aren&apos;t available here. Open the installed app on your phone.
      </p>
    );
  if (state === 'blocked')
    return (
      <p className="text-[13px] text-muted-foreground">
        Notifications are blocked for this app. Allow them in your phone&apos;s settings, then come
        back here.
      </p>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {state === 'off' ? (
          <Button onClick={turnOn} disabled={pending} size="sm" className="rounded-lg">
            Turn on pop-ups
          </Button>
        ) : (
          <>
            <Button onClick={test} disabled={pending} size="sm" variant="outline" className="rounded-lg">
              Send a test
            </Button>
            <Button onClick={turnOff} disabled={pending} size="sm" variant="outline" className="rounded-lg">
              Turn off
            </Button>
          </>
        )}
      </div>
      {message ? <p className="text-[12px] text-muted-foreground">{message}</p> : null}
    </div>
  );
}
