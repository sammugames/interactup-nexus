# Sammu Games 2.0

A Node.js + Express + Socket.IO community and games foundation using **Cloud Firestore** through the Firebase Admin SDK.

## Local setup (Termux / Linux)

1. Use Node.js 20 or newer.
2. In Firebase Console, make sure the Firestore database has been created (Build → Firestore Database). Then create a private Firebase service-account key in Project settings → Service accounts. Keep the downloaded JSON outside this repository.
3. Copy `.env.example` to `.env`. Set `FIREBASE_PROJECT_ID=sammugames-38bc8`, `GOOGLE_APPLICATION_CREDENTIALS` to the absolute path of the private JSON key, and set a random `JWT_SECRET` with at least 32 characters.
4. Run `npm install`.
5. Run `npm run check`, then `npm start`.
6. Open `http://localhost:8080`.

Example Termux key storage: put the downloaded key under a private directory such as `$HOME/.config/sammu/firebase-service-account.json`; do not put it in the Git repository or share it in chat.

## Firestore data

The server uses collections for users, reservedUsernames, rooms, notifications, scores and reports. Room chat history is stored in each room's `messages` subcollection. Username registration uses a Firestore transaction to reserve normalized usernames atomically. Deleted accounts are soft-deleted and their usernames remain reserved.

Firestore client rules are deny-all because this app accesses Firestore only from the trusted server using Firebase Admin. Admin SDK bypasses Firestore rules, so every server endpoint must validate authentication and permissions. Never change rules to public read/write.

## Current implementation notes

- Username/password accounts, guest chat, public rooms, owner-only private rooms, profiles, friend requests, notifications, reports, score storage, leaderboard, and Cloudflare Workers AI endpoints are wired to Firestore.
- Only Cosmic Click is currently playable in the browser; other listed games are clearly marked Coming soon.
- Private rooms are currently owner-only; invite/member management is not implemented.
- Avatar uploads use local disk storage. They will not persist across ephemeral hosting restarts unless moved to persistent/object storage.
- This is a development foundation, not a production-ready public launch. Test auth, Firestore permissions, chat, abuse controls, uploads and rate limits before exposing it publicly.

## Safety and secrets

Never commit `.env`, Firebase service-account JSON, Cloudflare tokens, or other secrets. Rotate any credential that is accidentally exposed. No deployment is performed by these setup steps.
