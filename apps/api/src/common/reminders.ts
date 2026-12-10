import { config } from '../config';

/** One Intl call so "today" follows the gym's own time zone. */
export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

export interface OutboundMessage {
  to: string;
  memberName: string;
  memberCode: string;
  packageName: string;
  expiry: string;
  daysLeft: number;
}

export function whatsappConfigured(): boolean {
  const c = config();
  return Boolean(c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID && c.WHATSAPP_TEMPLATE);
}

/**
 * Sends one approved template message through the WhatsApp Business Cloud API.
 * Nothing calls this by itself: it runs only when a person presses Send on a member.
 * The access token is read here, on the server, and is never logged or returned to a browser.
 * Returns the provider's message id; throws with a short reason when WhatsApp refuses.
 */
export async function sendWhatsApp(m: OutboundMessage, fetchImpl: typeof fetch = fetch): Promise<string> {
  const c = config();
  const res = await fetchImpl(`https://graph.facebook.com/${c.WHATSAPP_API_VERSION}/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${c.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: m.to,
      type: 'template',
      template: {
        name: c.WHATSAPP_TEMPLATE,
        language: { code: c.WHATSAPP_TEMPLATE_LANG },
        components: [
          {
            type: 'body',
            parameters: [m.memberName, m.memberCode, m.packageName, m.expiry, String(Math.max(m.daysLeft, 0))].map((text) => ({ type: 'text', text })),
          },
        ],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok || !json.messages?.[0]?.id) throw new Error((json.error?.message ?? `WhatsApp answered ${res.status}`).slice(0, 200));
  return json.messages[0].id;
}
