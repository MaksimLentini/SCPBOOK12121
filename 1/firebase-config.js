// firebase-config.js — ТОЛЬКО CLIENT SDK (без service-account-key.json)
const { initializeApp } = require('firebase/app');
const { getFirestore } = require('firebase/firestore');

var firebaseConfig = {
  apiKey: "AIzaSyAf11clM_4tMDIcBPWxgwGLBu328Prc3UQ",
  authDomain: "contersfoxfan.firebaseapp.com",
  projectId: "contersfoxfan",
  storageBucket: "contersfoxfan.firebasestorage.app",
  messagingSenderId: "236709736868",
  appId: "1:236709736868:web:b6f4dd38a73df7bdb3d131",
  measurementId: "G-2NVZVR2SVE"
};

var app;
var db;
var isInitialized = false;

try {
  app = initializeApp(firebaseConfig);
  db = getFirestore(app);
  isInitialized = true;
  console.log('✅ Firebase Client подключен успешно!');
} catch (error) {
  console.error('❌ Ошибка подключения к Firebase:', error.message);
  db = null;
}

module.exports = {
  db: db,
  app: app,
  isInitialized: isInitialized
};
