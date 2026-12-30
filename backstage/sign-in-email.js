// The approved stage email treatment, isolated from marketing and signup sends.
// All code and instructions are live text. The crest is the shared inline banner.
import stage from '../functions/_shared/stage-v3.js';

const table = 'role="presentation" border="0" cellspacing="0" cellpadding="0"';
const sans = 'Arial,Helvetica,sans-serif';
const display = 'Anton,Impact,Haettenschweiler,Arial Narrow,Arial,sans-serif';
const small = 'font:700 11px/16px '+sans+';text-transform:uppercase;letter-spacing:2px;';
const line = width => `<td width="${width}%" valign="middle"><div style="height:1px;font-size:1px;line-height:1px;background:#575757">&nbsp;</div></td>`;
const cid = 'showdown-stage-v3';

export function signInEmail(code) {
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw new TypeError('Expected an eight-digit sign-in code');
  const subject = 'Your Backstage sign-in code';
  const instructions = 'Enter this code in the browser where you requested it. It expires in ten minutes.';
  const warning = 'Never share this code. If you didn’t request access, ignore this email.';
  const text = 'Your SHOWDOWN Backstage code is '+code+'.\n\n'+instructions+'\n\n'+warning;
  const html = `<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no"><meta name="x-apple-disable-message-reformatting">
<title>${subject}</title>
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%}
  table,td{mso-table-lspace:0;mso-table-rspace:0}
  a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
  @media only screen and (max-width:640px){
    .outer{padding:0!important}.pad{padding-left:7%!important;padding-right:7%!important}
    .headline{font-size:34px!important;letter-spacing:-.7px!important}
    .copy{font-size:16px!important}.detail{font-size:29px!important;letter-spacing:2px!important}
    .eyebrow{font-size:10px!important;letter-spacing:1.3px!important}
  }
</style></head>
<body style="margin:0;padding:0;background:#e5e5e5;">
<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Sign in to SHOWDOWN Backstage within ten minutes. Never share your code.</div>
<table ${table} width="100%" bgcolor="#e5e5e5"><tr><td class="outer" align="center" style="padding:24px 0;">
<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table ${table} width="100%" align="center" bgcolor="#080808" style="table-layout:fixed;width:100%;max-width:640px;margin:0 auto;border-collapse:collapse;background:#080808;">
  <tr><td align="center">
    <img width="640" src="cid:${cid}" alt="SHOWDOWN Championship" style="display:block;border:0;width:100%;max-width:640px;height:auto;font:900 24px/1.7 ${sans};color:#fff;text-align:center;">
  </td></tr>
  <tr><td class="pad" align="center" style="padding:10px 48px 34px;text-align:center;">
    <table ${table} align="center" width="100%" style="max-width:388px;margin:0 auto;">
      <tr>${line(20)}<td class="eyebrow" align="center" style="${small}color:#ccc;padding:0 8px;">Backstage</td>${line(20)}</tr>
    </table>
    <h1 class="headline" style="margin:18px auto 20px;color:#fff;font:700 53px/1.12 ${display};text-transform:uppercase;letter-spacing:-1.2px;">Sign in</h1>
    <table ${table} width="100%" align="center" style="max-width:486px;margin:0 auto;table-layout:fixed;">
      <tr><td align="center" class="copy" style="color:#ededed;font:18px/1.5 ${sans};">${instructions}</td></tr>
      <tr><td style="padding:25px 0 0;">
        <table ${table} width="100%" bgcolor="#f6f6f6" style="background:#f6f6f6;table-layout:fixed;border-top:3px solid #ccc;">
          <tr><td align="center" style="padding:20px 8px 22px;">
            <div style="${small}color:#535353;">One-time code</div>
            <div class="detail" dir="ltr" style="margin-top:6px;font:700 38px/1.22 ${sans};letter-spacing:4px;color:#090909;">${code}</div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </td></tr>
  <tr><td class="pad" align="center" style="padding:0 48px 29px;">
    <table ${table} width="100%"><tr>${line(38)}
      <td align="center" aria-hidden="true" style="font:12px/16px ${sans};color:#ccc;white-space:nowrap;">&#9733; &nbsp;&#9733; &nbsp;&#9733;</td>
    ${line(38)}</tr></table>
    <p style="font:14px/21px ${sans};color:#bbb;margin:20px auto 0;max-width:420px;">${warning}</p>
  </td></tr>
</table><!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
  return {subject, text, html, attachments:[{
    filename:'stage-v2.jpg', content_type:'image/jpeg', content_id:cid, content:stage
  }]};
}
