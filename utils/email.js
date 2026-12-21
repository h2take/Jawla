const nodemailer = require("nodemailer");
const { convert } = require("html-to-text");

const APP_NAME = "Jawla";

const escapeHtml = (str) =>
  String(str).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

module.exports = class Email {
  constructor(user, url) {
    this.to = user.email;
    this.firstName = escapeHtml(user.name.split(" ")[0]);
    this.url = url;
    this.from = `${APP_NAME} <${process.env.BREVO_EMAIL_FROM}>`;
  }

  newTransport() {
    return nodemailer.createTransport({
      host: process.env.BREVO_EMAIL_HOST,
      port: Number(process.env.BREVO_EMAIL_PORT),
      auth: {
        user: process.env.BREVO_EMAIL_USERNAME,
        pass: process.env.BREVO_EMAIL_PASSWORD,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  buildHTML(subject, bodyText, buttonText) {
    return `
      <div style="font-family: sans-serif; max-width: 500px; margin: auto;">
        <h2>${subject}</h2>
        <p>Hi ${this.firstName},</p>
<p>${bodyText}</p>
        ${
          this.url
            ? `<a href="${this.url}" style="display:inline-block; padding:10px 20px; background:#333; color:#fff; text-decoration:none;">${buttonText}</a>`
            : ""
        }
        <p>If you didn't request this, you can ignore this email.</p>
      </div>
    `;
  }

  async send(subject, bodyText, buttonText = "Click here") {
    const html = this.buildHTML(subject, bodyText, buttonText);
    await this.newTransport().sendMail({
      from: this.from,
      to: this.to,
      subject,
      html,
      text: convert(html),
    });
  }

  async sendWelcome() {
    await this.send(
      `Welcome to ${APP_NAME}!`,
      "Thanks for joining. Start exploring tours across Syria.",
      "Get started",
    );
  }

  async sendPasswordResetCode(code) {
    await this.send(
      "Your password reset code (valid for 10 minutes)",
      `Use this code in the app to reset your password:<br><br>
       <strong style="font-size:28px; letter-spacing:6px;">${code}</strong>`,
    );
  }
};
