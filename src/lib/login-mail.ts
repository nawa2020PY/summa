import nodemailer from "nodemailer";

function settings() {
  const { SUMMA_SMTP_HOST: host, SUMMA_SMTP_USER: user, SUMMA_SMTP_PASSWORD: pass, SUMMA_SMTP_FROM: from } = process.env;
  const port = Number(process.env.SUMMA_SMTP_PORT || 587);
  return host && user && pass && from && Number.isInteger(port) && port > 0 && port <= 65535
    ? { from, options: { host, port, auth: { user, pass }, secure: port === 465, requireTLS: port !== 465,
      connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000 } }
    : null;
}

export function loginMailConfigured() {
  return settings() !== null;
}

export async function sendLoginCode(email: string, code: string) {
  const config = settings();
  if (!config) throw new Error("SMTP sin configurar");
  await nodemailer.createTransport(config.options).sendMail({
    from: config.from,
    to: email,
    subject: "Código de ingreso a SUMMA",
    text: `Tu código de ingreso a SUMMA es ${code}. Vence en 5 minutos. Si no solicitaste el ingreso, ignorá este correo.`,
  });
}


export async function sendRegistrationConfirmation(email: string, url: URL) {
  const config = settings();
  if (!config) throw new Error("SMTP sin configurar");
  await nodemailer.createTransport(config.options).sendMail({
    from: config.from,
    to: email,
    subject: "Confirmá tu correo para ingresar a SUMMA",
    text: `Para confirmar tu nueva cuenta de SUMMA, abrí este enlace:\n\n${url.href}\n\nSi no solicitaste esta cuenta, ignorá este correo.`,
  });
}
