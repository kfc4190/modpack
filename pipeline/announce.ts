export type AnnounceEvent = {
  version: string;
  added: number;
  removed: number;
  updated: number;
};

/**
 * NO-OP HOOK. Discord announcements are postponed.
 * Do not send webhooks from here. A later change can replace this function.
 */
export async function announceDiscord(_event: AnnounceEvent): Promise<void> {
  return;
}
