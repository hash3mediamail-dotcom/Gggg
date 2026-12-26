import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type { PostItem, Profile } from '../types/hash3';

// Constants synchronized verbatim with firebase-blueprint.json
const MAX_FIRST_NAME = 60;
const MAX_LAST_NAME = 60;
const MAX_FULL_NAME = 120;
const MAX_USERNAME = 40;
const MAX_URL = 500;
const MAX_MEDIA_URL = 600;
const MAX_BIO = 300;
const MAX_CAPTION = 2000;
const MAX_EMAIL = 160;
const MAX_PHONE = 40;
const MAX_REF_CODE = 32;

function clip(value: string | null | undefined, max: number): string {
  return (value || '').trim().slice(0, max);
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || 'item';
}

/**
 * Syncs the authenticated Firebase user's public profile (zero PII) and isolated private account doc.
 * Respects Eight Pillars schema & immutability rules.
 */
export async function syncUserProfileToFirestore(profile: Profile): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = fbUser.uid;
  const pubPath = `users/${uid}`;
  const privPath = `users/${uid}/private/info`;

  const usernameClean =
    clip(profile.username, MAX_USERNAME).replace(/[^a-zA-Z0-9._\-]/g, '') ||
    `user_${uid.slice(0, 6)}`;

  const safeFollowers = Number.isFinite(Number(profile.followers_count))
    ? Math.max(0, Math.floor(Number(profile.followers_count)))
    : 0;
  const safeFollowing = Number.isFinite(Number(profile.following_count))
    ? Math.max(0, Math.floor(Number(profile.following_count)))
    : 0;
  const safeUsername = usernameClean.length >= 2 ? usernameClean : `h3_${uid.slice(0, 5)}`;
  const safeFullName = clip(profile.full_name || safeUsername, MAX_FULL_NAME) || safeUsername;

  const pubRef = doc(db, 'users', uid);
  let pubExists = false;
  try {
    const pubSnap = await getDoc(pubRef);
    pubExists = pubSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, pubPath);
  }

  if (!pubExists) {
    try {
      await setDoc(pubRef, {
        uid,
        firstName: clip(profile.first_name || safeFullName, MAX_FIRST_NAME),
        lastName: clip(profile.last_name, MAX_LAST_NAME),
        fullName: safeFullName,
        username: safeUsername,
        avatarUrl: clip(profile.avatar_url, MAX_URL),
        bio: clip(profile.bio, MAX_BIO),
        gender: profile.gender === 'female' || profile.gender === 'other' ? profile.gender : 'male',
        followersCount: safeFollowers,
        followingCount: safeFollowing,
        isVerified: false,
        professionalMode: Boolean(profile.professional_mode),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, pubPath);
    }
  } else {
    try {
      await updateDoc(pubRef, {
        firstName: clip(profile.first_name || safeFullName, MAX_FIRST_NAME),
        lastName: clip(profile.last_name, MAX_LAST_NAME),
        fullName: safeFullName,
        username: safeUsername,
        avatarUrl: clip(profile.avatar_url, MAX_URL),
        bio: clip(profile.bio, MAX_BIO),
        gender: profile.gender === 'female' || profile.gender === 'other' ? profile.gender : 'male',
        professionalMode: Boolean(profile.professional_mode),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, pubPath);
    }
  }

  const privRef = doc(db, 'users', uid, 'private', 'info');
  let privExists = false;
  try {
    const privSnap = await getDoc(privRef);
    privExists = privSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privPath);
  }

  if (!privExists) {
    try {
      await setDoc(privRef, {
        uid,
        email: clip(profile.email || fbUser.email || '', MAX_EMAIL),
        phone: clip(profile.phone || '', MAX_PHONE),
        role: 'user',
        referralCode: clip(profile.referral_code || '', MAX_REF_CODE),
        verificationStatus: 'unverified',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, privPath);
    }
  }
}

/**
 * Mirrors a newly created post into Firestore when signed in via Firebase Auth.
 */
export async function syncPostToFirestore(post: PostItem): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const postId = safeId(post.id);
  const path = `posts/${postId}`;

  try {
    await setDoc(doc(db, 'posts', postId), {
      authorId: fbUser.uid,
      authorName: clip(post.author_name || 'Hash3 Member', MAX_FULL_NAME),
      authorUsername: clip(post.author_username || 'member', MAX_USERNAME),
      authorAvatar: clip(post.author_avatar || '', MAX_URL),
      authorVerified: Boolean(post.author_verified),
      feedType: post.feed_type,
      mediaType: post.media_type,
      visibility: post.visibility === 'followers' ? 'followers' : 'public',
      caption: clip(post.caption || '', MAX_CAPTION),
      mediaUrl: clip(post.media_url || '', MAX_MEDIA_URL),
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      viewsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
