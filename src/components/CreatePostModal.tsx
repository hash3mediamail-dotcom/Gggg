import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  X,
  Upload,
  Image as ImageIcon,
  Video,
  FileText,
  Clapperboard,
  Globe,
  Lock,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile } from '../lib/fastUpload';
import type { MediaType, PostFeedType, PostItem, PostVisibility, Profile } from '../types/hash3';
import { Avatar } from './Avatar';

interface CreatePostModalProps {
  open: boolean;
  currentUser: Profile;
  defaultFeed?: PostFeedType;
  isAdmin?: boolean;
  onClose: () => void;
  onUserUpdated: (user: Profile) => void;
  onCreated: (post: PostItem) => void;
}

export function CreatePostModal({
  open,
  currentUser,
  defaultFeed = 'home',
  isAdmin = false,
  onClose,
  onUserUpdated,
  onCreated,
}: CreatePostModalProps) {
  const [feedType, setFeedType] = useState<PostFeedType>(defaultFeed);
  const [mediaType, setMediaType] = useState<MediaType>(
    defaultFeed === 'video' ? 'video' : defaultFeed === 'reel' ? 'reel' : 'text'
  );
  const [caption, setCaption] = useState('');
  const [uploadedMediaUrl, setUploadedMediaUrl] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setFeedType(defaultFeed);
      setMediaType(defaultFeed === 'video' ? 'video' : defaultFeed === 'reel' ? 'reel' : 'text');
      setError('');
    }
  }, [open, defaultFeed]);

  if (!open) return null;

  const savedDefaultVisibility = currentUser.default_post_visibility ?? null;
  const needsFirstTimePrivacyChoice = savedDefaultVisibility === null;

  async function handleChooseDefaultPrivacy(choice: PostVisibility) {
    setError('');
    setSavingPrivacy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ default_post_visibility: choice }),
      });
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save default post privacy.');
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(file.name);
    const kind = isVideo ? 'video' : 'photo';
    setUploadedFileName(file.name);
    if (kind === 'video' && mediaType === 'text') setMediaType('video');
    if (kind === 'photo' && mediaType === 'text') setMediaType('photo');
    setUploading(true);
    try {
      const url = await fastUploadFile(file, kind);
      setUploadedMediaUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (needsFirstTimePrivacyChoice) {
      setError('Please choose Post as Public or Post as Private first to save your default.');
      return;
    }
    if (mediaType !== 'text' && !uploadedMediaUrl) {
      setError(`Please upload a ${mediaType === 'photo' ? 'photo' : 'video'} file from your device.`);
      return;
    }
    if (!caption.trim() && !uploadedMediaUrl) {
      setError('Write something or upload a photo/video.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ post: PostItem }>('/api/posts', {
        method: 'POST',
        body: JSON.stringify({
          feed_type: feedType,
          media_type: mediaType,
          visibility: savedDefaultVisibility,
          caption,
          media_url: uploadedMediaUrl || undefined,
        }),
      });
      setCaption('');
      setUploadedMediaUrl('');
      setUploadedFileName('');
      onCreated(res.post);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setSubmitting(false);
    }
  }

  const types: Array<{ id: MediaType; label: string; icon: typeof FileText }> = [
    { id: 'text', label: 'Text', icon: FileText },
    { id: 'photo', label: 'Photo', icon: ImageIcon },
    { id: 'video', label: 'Video', icon: Video },
    { id: 'reel', label: 'Reel', icon: Clapperboard },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-white flex flex-col w-full h-[100dvh]"
      role="dialog"
      aria-modal="true"
      aria-label="Create Post"
    >
      <form onSubmit={handleSubmit} className="flex flex-col w-full h-full">
        {/* Full-Page Top Bar */}
        <header className="px-3 sm:px-6 h-14 border-b border-[#E4E6EB] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-10 h-10 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#0B1B3F] shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-base sm:text-lg font-bold text-[#0B1B3F] truncate">Create Post</h2>
          </div>

          <button
            type="submit"
            disabled={submitting || uploading || savingPrivacy || needsFirstTimePrivacyChoice}
            className="min-h-[38px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-sm font-bold transition-colors shrink-0"
          >
            {submitting ? 'Posting...' : 'Post'}
          </button>
        </header>

        {/* Full-Page Scrollable Body */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 py-5 space-y-5">
            {error && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {error}
              </div>
            )}

            {/* Author Row (Facebook-style profile icon + profile name) */}
            <div className="flex items-center gap-3">
              <Avatar name={currentUser.full_name} src={currentUser.avatar_url} size="md" />
              <div className="min-w-0">
                <p className="text-[15px] font-bold text-[#0B1B3F] truncate">
                  {currentUser.full_name}
                </p>
                <p className="text-xs text-[#64748B] truncate">@{currentUser.username}</p>
              </div>
            </div>

            {/* First-Time Default Privacy Choice ONLY — disappears immediately after choosing */}
            {needsFirstTimePrivacyChoice && (
              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#CFE0FF] space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1B3F]">
                    Choose your default post privacy
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Pick once to save as your default. You can change it anytime later in Settings.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={savingPrivacy}
                    onClick={() => handleChooseDefaultPrivacy('public')}
                    className="p-3.5 rounded-xl border-2 border-[#E4E6EB] bg-white hover:border-[#1877F2] hover:bg-[#E7F3FF]/60 text-left transition-colors disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1B3F]">
                      <Globe className="w-4 h-4 text-[#1877F2]" />
                      Post as Public
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Your post goes to every user on Hash3 Media.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={savingPrivacy}
                    onClick={() => handleChooseDefaultPrivacy('followers')}
                    className="p-3.5 rounded-xl border-2 border-[#E4E6EB] bg-white hover:border-[#1877F2] hover:bg-[#E7F3FF]/60 text-left transition-colors disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1B3F]">
                      <Lock className="w-4 h-4 text-[#1877F2]" />
                      Post as Private
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Your post goes only to your followers.
                    </p>
                  </button>
                </div>
              </div>
            )}

            {/* Caption */}
            <textarea
              rows={7}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="What's on your mind?"
              className="w-full px-1 py-2 text-base sm:text-lg text-[#0B1B3F] placeholder:text-[#94A3B8] focus:outline-none resize-none bg-transparent"
            />

            {/* Direct File Upload Preview */}
            {mediaType !== 'text' && (
              <div className="space-y-3">
                <label className="w-full min-h-[120px] rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#1877F2] flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors px-4 py-6 text-center">
                  <Upload className="w-7 h-7 text-[#1877F2]" />
                  <span className="text-sm font-semibold text-[#0B1B3F]">
                    {uploading
                      ? 'Uploading file...'
                      : uploadedFileName
                      ? uploadedFileName
                      : `Tap to upload a ${mediaType === 'photo' ? 'photo' : 'video'} (max 8 MB)`}
                  </span>
                  <span className="text-xs text-[#64748B]">
                    {mediaType === 'photo' ? 'PNG, JPG, WEBP, GIF' : 'MP4, WEBM, MOV'}
                  </span>
                  <input
                    type="file"
                    accept={mediaType === 'photo' ? 'image/*' : 'video/*'}
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </label>

                {uploadedMediaUrl && (
                  <div className="rounded-2xl overflow-hidden bg-black relative">
                    {mediaType === 'photo' ? (
                      <img
                        src={resolveMediaUrl(uploadedMediaUrl)}
                        alt="Upload preview"
                        className="w-full max-h-[380px] object-contain"
                      />
                    ) : (
                      <video
                        src={resolveMediaUrl(uploadedMediaUrl)}
                        controls
                        playsInline
                        className="w-full max-h-[380px] object-contain"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedMediaUrl('');
                        setUploadedFileName('');
                      }}
                      className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
                      aria-label="Remove uploaded media"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Full-Page Bottom Composer Controls */}
        <footer className="border-t border-[#E4E6EB] bg-white px-4 sm:px-6 py-3 shrink-0">
          <div className="max-w-2xl mx-auto space-y-2.5">
            <div className="grid grid-cols-4 gap-2">
              {types.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setMediaType(id);
                    setUploadedMediaUrl('');
                    setUploadedFileName('');
                    if (id === 'reel' && feedType === 'home') setFeedType('reel');
                    if (id === 'video' && feedType === 'home') setFeedType('video');
                  }}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    mediaType === id
                      ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                      : 'border-[#E4E6EB] text-[#65676B] hover:bg-[#F0F2F5]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-[#64748B] shrink-0">Post to:</label>
              <select
                value={feedType}
                onChange={(e) => setFeedType(e.target.value as PostFeedType)}
                className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#CED0D4] bg-white text-xs font-semibold text-[#0B1B3F] focus:border-[#1877F2] focus:outline-none"
              >
                <option value="home">Home Feed</option>
                <option value="video">Hash3 Video Feed</option>
                <option value="reel">Hash3 Reels</option>
                {isAdmin && <option value="announcement">Announcement to All Users</option>}
              </select>
            </div>
          </div>
        </footer>
      </form>
    </div>
  );
}
