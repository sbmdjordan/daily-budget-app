'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Posts straight to Auth.js's own endpoint rather than through a server
 * action. A server action's id changes on every deploy, so a sign-in page left
 * open (or cached by the installed PWA) across a deploy submitted to an action
 * that no longer existed: nothing reached the server, no email was sent, and
 * the page gave no sign of it (2026-10-14).
 */
export function SignInForm({ redirectTo }: { redirectTo: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get('email');
    setPending(true);
    setError(null);
    try {
      const res = await signIn('resend', { email, redirectTo, redirect: false });
      if (res?.error) throw new Error(res.error);
      router.push('/sign-in/check-email');
    } catch {
      setError("Couldn't send the link. Check your connection and try again.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-10 space-y-3">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          placeholder="you@example.com"
          autoComplete="email"
          className="h-11 font-mono text-[15px]"
        />
      </div>
      <Button type="submit" size="lg" className="h-11 w-full rounded-xl" disabled={pending}>
        {pending ? 'Sending…' : 'Send magic link'}
      </Button>
      {error ? (
        <p role="alert" className="text-center text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      <p className="pt-1 text-center text-[12px] text-muted-foreground">
        Links expire after 24 hours.
      </p>
    </form>
  );
}
