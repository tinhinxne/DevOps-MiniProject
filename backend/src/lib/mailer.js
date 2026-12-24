const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 587,
  secure: false,
  requireTLS: true,
  auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
});

const sendMail = (opts) =>
  transporter.sendMail({ from: `"Maw3idi" <${process.env.MAIL_USER}>`, ...opts });

module.exports = { sendMail };