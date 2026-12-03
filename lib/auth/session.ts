import { auth } from '@/auth';

/**
 * Get the current user's id, or throw Unauthorized if no session.
 * Use in server actions / server components that require auth.
 */
export async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error('Unauthorized');
  return session.user.id;
}
