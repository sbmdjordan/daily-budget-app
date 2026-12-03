import { redirect } from 'next/navigation';
import { auth } from '@/auth';

export default async function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect('/sign-in');

  return (
    <div className="min-h-screen bg-background">
      <main
        className="mx-auto flex min-h-screen max-w-md flex-col px-5 pb-6"
        style={{ paddingTop: 'max(2rem, env(safe-area-inset-top))' }}
      >
        {children}
      </main>
    </div>
  );
}
