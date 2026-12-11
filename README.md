# Sammu Games 2.0

Sammu Games 2.0 runs on Node.js, Express and Socket.IO. It does not require Firebase, Firestore, a database, account registration, passwords or authentication.

## Run locally (Termux / Linux)

1. Use Node.js 20 or newer.
2. Run `npm install`.
3. Run `npm run check`.
4. Run `PORT=8000 npm start` and open `http://localhost:8000`.

Players choose a display username in the browser. Public rooms, chat history during the current server session, and scores are held in memory and reset when the server restarts.

## Optional AI

Sammu AI chat and image generation can use Cloudflare Workers AI. Add `CF_ACCOUNT_ID` and `CF_API_TOKEN` to a private `.env` file to enable those optional features. The rest of the site works without them.

## Notes

- No Firebase SDK or Firebase credentials are used.
- No database is used.
- Usernames are display names, not reserved accounts; duplicate names are possible.
- Friend requests, persistent profiles, saved notifications and permanent leaderboards require persistent accounts/storage and are not available in this no-database version.
- Do not commit API tokens or private credentials.
