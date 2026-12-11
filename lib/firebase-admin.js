"use strict";

const admin = require("firebase-admin");

function initializeFirebaseAdmin() {
  if (admin.apps.length) return admin.firestore();

  const projectId = process.env.FIREBASE_PROJECT_ID || "sammugames-38bc8";
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

  if (raw) {
    let serviceAccount;
    try {
      serviceAccount = JSON.parse(raw);
    } catch {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON must contain valid JSON.");
    }
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id
    });
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      projectId
    });
  } else {
    throw new Error(
      "Firebase credentials missing. Set GOOGLE_APPLICATION_CREDENTIALS to a private service-account JSON file path, or set FIREBASE_SERVICE_ACCOUNT_JSON privately. Never commit credentials."
    );
  }

  return admin.firestore();
}

module.exports = { initializeFirebaseAdmin };
