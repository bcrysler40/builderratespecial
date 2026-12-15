# Builder Rate Special – interactive map

Live: https://builderratespecial.com (www redirects; builderratespecial.vercel.app also works)

Static site deployed on Vercel (project `builderratespecial`). Southern Home Loans – Brandon Crysler.

- `index.html`, `listings/index.html` – map page
- `manifest.webmanifest`, `sw.js`, `icons/` – installable app ("Builder Rate Special"). Bump `VERSION` in sw.js whenever the page changes.
- `vercel.json` – headers
- `api/lead.js` – receives the lead form and delivers it to bc@southernhl.co and HubSpot from the server. Optional: set `RESEND_API_KEY` in Vercel to add Resend email.
