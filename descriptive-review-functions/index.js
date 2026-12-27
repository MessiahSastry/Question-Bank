"use strict";
const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const createRouter = require("./router.cjs");
const createQuestionPaperRouter = require("./question-papers.cjs");
if (!admin.apps.length) admin.initializeApp();
let app;
exports.descriptiveReviewApi = onRequest(
  {
    region: "asia-south1",
    memory: "512MiB",
    timeoutSeconds: 300,
    maxInstances: 2,
    concurrency: 2,
    invoker: "public",
  },
  (req, res) => {
    if (!app) {
      app = express();
      app.use(
        cors({
          origin: [
            "https://messiahsastry.github.io",
            "https://stpatricks-questionbank.firebaseapp.com",
            "https://stpatricks-questionbank.web.app",
          ],
        }),
      );
      app.use(express.json({ limit: "2mb" }));
      app.use(
        "/api/v1/question-paper-uploads",
        createQuestionPaperRouter({
          express, multer, admin, db: admin.firestore(),
          encryptionSecret: process.env.CAMPUS_DESCRIPTIVE_REVIEW_KEY,
          bucketName: "stpatricks-questionbank.firebasestorage.app",
        }),
      );
      app.use(
        "/api/v1/descriptive-reviews",
        createRouter({
          express,
          multer,
          admin,
          db: admin.firestore(),
          encryptionSecret: process.env.CAMPUS_DESCRIPTIVE_REVIEW_KEY,
          bucketName: "stpatricks-questionbank.firebasestorage.app",
        }),
      );
    }
    return app(req, res);
  },
);

