import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { SignInForm } from './_sign-in-form';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { callbackUrl } = await searchParams;
  // Same-site paths only, so the link can't be used to bounce someone elsewhere.
  const redirectTo =
    callbackUrl?.startsWith('/') && !callbackUrl.startsWith('//') ? callbackUrl : '/';

  const session = await auth();
  if (session?.user) redirect(redirectTo);

  return (
    <main className="flex min-h-screen flex-col bg-background px-6 py-12">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-between">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon.png"
            alt="Daily Budget"
            width={48}
            height={48}
            className="size-12 rounded-2xl"
          />
          <h1 className="mt-9 text-[30px] font-semibold tracking-tight">
            Welcome back.
          </h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
            A magic link, no passwords. We&apos;ll email it to you.
          </p>
        </div>

        <SignInForm redirectTo={redirectTo} />

        <p className="mt-12 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Daily Budget
        </p>
      </div>
    </main>
  );
}
