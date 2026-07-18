// firebase-db.js — слой доступа к данным поверх Firestore (Client SDK)
const { db } = require('./firebase-config');
const {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, writeBatch
} = require('firebase/firestore');

function requireDb() {
  if (!db) throw new Error('Firestore не инициализирован — проверьте firebase-config.js и подключение к интернету.');
  return db;
}

const usersCol = () => collection(requireDb(), 'users');
const sectionsCol = () => collection(requireDb(), 'sections');
const topicsCol = () => collection(requireDb(), 'topics');
const postsCol = () => collection(requireDb(), 'posts');
const sessionsCol = () => collection(requireDb(), 'sessions');

const toObj = d => ({ id: d.id, ...d.data() });

// ---------------------------------------------------------------- users ---
async function getAllUsers() {
  const snap = await getDocs(usersCol());
  return snap.docs.map(toObj);
}
async function getUserById(id) {
  if (!id) return null;
  const d = await getDoc(doc(requireDb(), 'users', id));
  return d.exists() ? toObj(d) : null;
}
async function getUserByUsername(username) {
  const snap = await getDocs(query(usersCol(), where('usernameLower', '==', username.toLowerCase())));
  return snap.empty ? null : toObj(snap.docs[0]);
}
async function usersCount() {
  const snap = await getDocs(usersCol());
  return snap.size;
}
async function createUser({ username, salt, hash, role }) {
  const ref = await addDoc(usersCol(), {
    username, usernameLower: username.toLowerCase(), salt, hash, role, createdAt: Date.now()
  });
  return ref.id;
}
async function setUserRole(id, role) {
  await updateDoc(doc(requireDb(), 'users', id), { role });
}

// -------------------------------------------------------------- sections --
async function getAllSections() {
  const snap = await getDocs(sectionsCol());
  return snap.docs.map(toObj);
}
async function getSectionById(id) {
  if (!id) return null;
  const d = await getDoc(doc(requireDb(), 'sections', id));
  return d.exists() ? toObj(d) : null;
}
async function createSection({ title, description, createdBy }) {
  const ref = await addDoc(sectionsCol(), { title, description, createdBy, createdAt: Date.now() });
  return ref.id;
}
async function deleteSectionCascade(sectionId) {
  const topicsSnap = await getDocs(query(topicsCol(), where('sectionId', '==', sectionId)));
  const batch = writeBatch(requireDb());
  for (const t of topicsSnap.docs) {
    const postsSnap = await getDocs(query(postsCol(), where('topicId', '==', t.id)));
    postsSnap.docs.forEach(p => batch.delete(p.ref));
    batch.delete(t.ref);
  }
  batch.delete(doc(requireDb(), 'sections', sectionId));
  await batch.commit();
}

// ---------------------------------------------------------------- topics --
async function getTopicsBySection(sectionId) {
  const snap = await getDocs(query(topicsCol(), where('sectionId', '==', sectionId)));
  return snap.docs.map(toObj);
}
async function getTopicById(id) {
  if (!id) return null;
  const d = await getDoc(doc(requireDb(), 'topics', id));
  return d.exists() ? toObj(d) : null;
}
async function createTopic({ sectionId, title, createdBy, pinned }) {
  const ref = await addDoc(topicsCol(), { sectionId, title, createdBy, createdAt: Date.now(), pinned: !!pinned });
  return ref.id;
}
async function getRecentTopics(n) {
  const snap = await getDocs(query(topicsCol(), orderBy('createdAt', 'desc'), limit(n)));
  return snap.docs.map(toObj);
}

// ----------------------------------------------------------------- posts --
async function getPostsByTopic(topicId) {
  const snap = await getDocs(query(postsCol(), where('topicId', '==', topicId)));
  return snap.docs.map(toObj);
}
async function createPost({ topicId, userId, content }) {
  const ref = await addDoc(postsCol(), { topicId, userId, content, createdAt: Date.now() });
  return ref.id;
}

// -------------------------------------------------------------- sessions --
async function createSession(sid, userId) {
  await setDoc(doc(requireDb(), 'sessions', sid), { userId, createdAt: Date.now() });
}
async function getSession(sid) {
  const d = await getDoc(doc(requireDb(), 'sessions', sid));
  return d.exists() ? d.data() : null;
}
async function deleteSession(sid) {
  await deleteDoc(doc(requireDb(), 'sessions', sid));
}

module.exports = {
  getAllUsers, getUserById, getUserByUsername, usersCount, createUser, setUserRole,
  getAllSections, getSectionById, createSection, deleteSectionCascade,
  getTopicsBySection, getTopicById, createTopic, getRecentTopics,
  getPostsByTopic, createPost,
  createSession, getSession, deleteSession
};
