// Supabase Edge Function: auth-send-email
// "Send Email Hook": verstuurt de mails van het inlogsysteem
// (registratie bevestigen, wachtwoord vergeten, uitnodiging, ...)
// via Microsoft Graph vanaf een Achel-mailbox, in plaats van via SMTP.
//
// Vereiste secrets:
//   MS_CLIENT_ID, MS_TENANT_ID, MS_CLIENT_SECRET  (al ingesteld, zelfde als send-order-mail)
//   SEND_EMAIL_HOOK_SECRET                         (aan te maken bij Authentication > Hooks)
// Optioneel:
//   AUTH_MAIL_FROM  (standaard fabiano.venaruzzo@achelsekluis.be; later bv. noreply@achelsekluis.be)
//
// Deploy ZONDER JWT-controle: Supabase Auth ondertekent de aanvraag zelf met het hook-geheim.

// deno-lint-ignore-file no-explicit-any
import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";

const FROM_ADDRESS = (Deno.env.get("AUTH_MAIL_FROM") || "fabiano.venaruzzo@achelsekluis.be").toLowerCase();
const ALLOWED_DOMAIN = "@achelsekluis.be";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const APP_URL = "https://fabiano1991.github.io/Achel-POS-Promo/";

let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const res = await fetch(
    `https://login.microsoftonline.com/${Deno.env.get("MS_TENANT_ID")}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: Deno.env.get("MS_CLIENT_ID")!,
        client_secret: Deno.env.get("MS_CLIENT_SECRET")!,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      }),
    },
  );
  if (!res.ok) throw new Error(`Microsoft-token ophalen mislukt: ${res.status} ${await res.text()}`);

  const data = await res.json();
  cachedToken = {
    value: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in || 3600) - 300) * 1000,
  };
  return cachedToken.value;
}

async function sendMail(to: string, subject: string, html: string) {
  const token = await getAccessToken();
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(FROM_ADDRESS)}/sendMail`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: "HTML", content: html },
          toRecipients: [{ emailAddress: { address: to } }],
        },
        saveToSentItems: false,
      }),
    },
  );
  if (!res.ok) throw new Error(`Mail versturen mislukt: ${res.status} ${await res.text()}`);
}

function esc(v: unknown) {
  return String(v ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function verifyLink(tokenHash: string, type: string, redirectTo: string) {
  const u = new URL(`${SUPABASE_URL}/auth/v1/verify`);
  u.searchParams.set("token", tokenHash);
  u.searchParams.set("type", type);
  if (redirectTo) u.searchParams.set("redirect_to", redirectTo);
  return u.toString();
}

// Wachtwoord-reset: de knop gaat RECHTSTREEKS naar de app, met de
// eenmalige code in de link (?token_hash=...&type=recovery). De app
// wisselt die code pas in wanneer de gebruiker zelf op de link klikt.
// Zo kan Outlook ("Safe Links") of een eerdere klik de link niet
// vooraf "opgebruiken", en komt de gebruiker meteen op het scherm
// "Nieuw wachtwoord kiezen" i.p.v. op de aanmeldpagina.
function appRecoveryLink(tokenHash: string, redirectTo: string) {
  let base = APP_URL;
  try {
    const r = new URL(redirectTo);
    if (r.hostname === "fabiano1991.github.io") base = `${r.origin}${r.pathname}`;
  } catch (_e) {
    // ongeldige redirect: standaard app-adres gebruiken
  }
  const u = new URL(base);
  u.searchParams.set("token_hash", tokenHash);
  u.searchParams.set("type", "recovery");
  return u.toString();
}

function layout(title: string, intro: string, buttonText: string, link: string, extra = "") {
  const button = link
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 24px;">
         <tr><td style="background:#b58a3c;border-radius:10px;">
           <a href="${esc(link)}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:bold;color:#1c2a22;text-decoration:none;">${esc(buttonText)}</a>
         </td></tr>
       </table>
       <p style="margin:0 0 6px;font-size:13px;color:#7a7266;">Werkt de knop niet? Kopieer dan deze link in je browser:</p>
       <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#7a7266;">${esc(link)}</p>`
    : "";

  return `<!doctype html><html lang="nl"><body style="margin:0;padding:0;background:#f1ece2;font-family:Arial,Helvetica,sans-serif;color:#2b231b;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1ece2;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e3d9c6;">
<tr><td style="background:#1c2a22;padding:22px 28px;font-size:18px;font-weight:bold;color:#d8b36a;letter-spacing:.5px;">Achel POS</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 14px;font-size:22px;color:#1c2a22;">${esc(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#4c4339;">${intro}</p>
${button}
${extra}
<p style="margin:0;font-size:13px;line-height:1.6;color:#7a7266;">Heb je dit niet zelf aangevraagd? Dan mag je deze mail gewoon negeren.</p>
</td></tr>
<tr><td style="background:#1c2a22;padding:14px 28px;font-size:12px;color:#a9a08f;">Achelse Kluis · interne app</td></tr>
</table></td></tr></table></body></html>`;
}

function buildMail(user: any, d: any): { to: string; subject: string; html: string } {
  const type = d.email_action_type;
  const naam = user?.user_metadata?.naam ? `Hallo ${esc(user.user_metadata.naam)},` : "Hallo,";
  const link = d.token_hash ? verifyLink(d.token_hash, type, d.redirect_to) : "";
  const code = d.token
    ? `<p style="margin:0 0 20px;font-size:14px;color:#4c4339;">Of gebruik deze code: <strong style="font-size:18px;letter-spacing:2px;">${esc(d.token)}</strong></p>`
    : "";

  switch (type) {
    case "signup":
      return {
        to: user.email,
        subject: "Bevestig je account voor Achel POS",
        html: layout("Bevestig je account", `${naam}<br><br>Welkom bij Achel POS. Klik op de knop om je e-mailadres te bevestigen en je account te activeren.`, "Account bevestigen", link),
      };
    case "recovery": {
      const resetLink = d.token_hash ? appRecoveryLink(d.token_hash, d.redirect_to) : "";
      return {
        to: user.email,
        subject: "Nieuw wachtwoord instellen – Achel POS",
        html: layout("Nieuw wachtwoord instellen", `${naam}<br><br>Je vroeg een nieuw wachtwoord aan voor Achel POS. Klik op de knop om een nieuw wachtwoord te kiezen.`, "Nieuw wachtwoord kiezen", resetLink),
      };
    }
    case "invite":
      return {
        to: user.email,
        subject: "Je bent uitgenodigd voor Achel POS",
        html: layout("Je bent uitgenodigd", `${naam}<br><br>Je werd uitgenodigd om Achel POS te gebruiken. Klik op de knop om je account in te stellen.`, "Uitnodiging aanvaarden", link),
      };
    case "magiclink":
      return {
        to: user.email,
        subject: "Je inloglink voor Achel POS",
        html: layout("Inloggen bij Achel POS", `${naam}<br><br>Klik op de knop om in te loggen.`, "Inloggen", link, code),
      };
    case "email_change": {
      const newEmail = user.new_email || user.email;
      const hash = d.token_hash_new || d.token_hash;
      return {
        to: newEmail,
        subject: "Bevestig je nieuwe e-mailadres – Achel POS",
        html: layout("Bevestig je nieuwe e-mailadres", `${naam}<br><br>Klik op de knop om je nieuwe e-mailadres te bevestigen.`, "E-mailadres bevestigen", verifyLink(hash, type, d.redirect_to)),
      };
    }
    case "reauthentication":
      return {
        to: user.email,
        subject: "Je verificatiecode voor Achel POS",
        html: layout("Je verificatiecode", `${naam}<br><br>Gebruik onderstaande code om verder te gaan.`, "", "", code),
      };
    default:
      return {
        to: user.email,
        subject: "Bericht van Achel POS",
        html: layout("Bevestig je actie", `${naam}<br><br>Klik op de knop om verder te gaan.`, "Verder", link, code),
      };
  }
}

function hookError(message: string, status = 400) {
  return new Response(JSON.stringify({ error: { http_code: status, message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return hookError("Niet toegestaan", 405);

  const secret = (Deno.env.get("SEND_EMAIL_HOOK_SECRET") || "").replace("v1,whsec_", "");
  if (!secret) return hookError("SEND_EMAIL_HOOK_SECRET ontbreekt", 500);

  const payload = await req.text();
  let data: any;
  try {
    data = new Webhook(secret).verify(payload, Object.fromEntries(req.headers));
  } catch (_e) {
    return hookError("Ongeldige handtekening", 401);
  }

  const { user, email_data } = data;

  // Alleen Achel-adressen mogen een account aanmaken.
  if (email_data?.email_action_type === "signup" &&
      !String(user?.email || "").toLowerCase().endsWith(ALLOWED_DOMAIN)) {
    return hookError("Registreren kan alleen met een @achelsekluis.be-adres.", 400);
  }

  try {
    const mail = buildMail(user, email_data);
    await sendMail(mail.to, mail.subject, mail.html);
  } catch (err: any) {
    console.error("auth-send-email fout:", err?.message || err);
    return hookError("De e-mail kon niet verstuurd worden. Probeer later opnieuw.", 500);
  }

  return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
});
