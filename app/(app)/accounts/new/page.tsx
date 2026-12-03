import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { NewAccountForm } from './_form';

export default function NewAccountPage() {
  return (
    <div className="space-y-6">
      <Link
        href="/accounts"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} /> Accounts
      </Link>

      <header>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          New
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Add account</h1>
      </header>

      <NewAccountForm />
    </div>
  );
}
