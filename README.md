# Sammu Games 2.0

A cinematic gaming and community platform built with Node.js, Express, Socket.IO and MongoDB.

## Features in this foundation

- Username + password registration; usernames are normalized, unique and immutable.
- Optional Username/password authentication only. Players can also enter as guests; no Google account is required.

## Run locally

1. Install Node.js 20 or newer and MongoDB.
2. Copy `.env.example` to `.env` and set `MONGODB_URI` and a strong `JWT_SECRET`.
3. Run `npm install`.
4. Run `npm start`.
5. Open http://localhost:3000.

Username/password authentication only. Players can also enter as guests; no Google account is required.

## Deployment notes

- Set environment variables in the hosting provider's private environment settings.
- Use a persistent volume for `uploads/` if local profile uploads must survive redeploys; otherwise configure object storage before production.
- Use HTTPS in production. Secure cookies are enabled automatically in production.
- Configure MongoDB backups and restrict database network access.
- Keep the current production site untouched while testing this project on a separate port or host. Only switch port 3000 after confirming the existing process can safely be stopped.

## Important product rules

Usernames are case-insensitive, unique and immutable. Deleted usernames are reserved in a tombstone collection and cannot be registered again. Profile pictures, avatars and bios can be changed. Google is optional and never required to create a Sammu account.

This is the first integrated foundation, not a claim that every planned social/game feature is fully production-complete. Review security, persistence, moderation and load behaviour before opening it publicly.
