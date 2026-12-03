import { Mail } from 'lucide-react';

export default function CheckEmailPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm space-y-5 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Mail className="size-5" strokeWidth={1.75} />
        </div>
        <h1 className="text-[26px] font-semibold tracking-tight">Check your email</h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground">
          We&apos;ve sent you a sign-in link. Tap it to continue.
        </p>
        <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          Links expire after 24 hours
        </p>
      </div>
    </main>
  );
}
