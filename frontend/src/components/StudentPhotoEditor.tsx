import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../lib/api';
import { validateProfilePhotoFile } from '../lib/studentPhotoValidation';
import { useAuthenticatedImage } from '../hooks/useAuthenticatedImage';

interface StudentPhotoEditorProps {
  studentName: string;
  photoUrl?: string | null;
  uploadPath: string;
  invalidateQueryKey: unknown[];
}

export function StudentPhotoEditor({ studentName, photoUrl, uploadPath, invalidateQueryKey }: StudentPhotoEditorProps) {
  const queryClient = useQueryClient();
  const currentPhoto = useAuthenticatedImage(photoUrl);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const photoMut = useMutation({
    mutationFn: (file: File | null) => file
      ? api.put(uploadPath, file, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name),
            'X-File-Type': file.type,
          },
        })
      : api.delete(uploadPath),
    onSuccess: (_result, file) => {
      toast.success(file ? 'Profile photo updated' : 'Profile photo removed');
      setPhotoFile(null);
      queryClient.invalidateQueries({ queryKey: invalidateQueryKey });
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Profile photo update failed'),
  });

  const displayPhoto = photoPreview || currentPhoto;

  return (
    <div className="flex flex-col items-center gap-3">
      {displayPhoto ? (
        <img src={displayPhoto} alt={`${studentName}'s profile`} className="h-24 w-24 rounded-full border-2 border-emerald-100 object-cover shadow-sm" />
      ) : (
        <div className="flex h-24 w-24 items-center justify-center rounded-full bg-emerald-100 text-4xl font-bold text-emerald-700" aria-label="Default profile avatar">
          {studentName.trim().charAt(0).toUpperCase() || '?'}
        </div>
      )}
      <div className="flex w-full flex-wrap justify-center gap-2">
        {photoFile ? (
          <>
            <button type="button" onClick={() => photoMut.mutate(photoFile)} disabled={photoMut.isPending} className="btn-primary btn-sm">
              <Camera size={15} /> {photoMut.isPending ? 'Saving…' : 'Save photo'}
            </button>
            <button type="button" onClick={() => setPhotoFile(null)} disabled={photoMut.isPending} className="btn-secondary btn-sm">Cancel</button>
          </>
        ) : (
          <label className="btn-secondary btn-sm cursor-pointer">
            <Camera size={15} /> {currentPhoto ? 'Replace photo' : 'Upload photo'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              className="sr-only"
              disabled={photoMut.isPending}
              onChange={event => {
                const file = event.target.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                const error = validateProfilePhotoFile(file);
                if (error) return toast.error(error);
                setPhotoFile(file);
              }}
            />
          </label>
        )}
        {currentPhoto && !photoFile && (
          <button type="button" onClick={() => photoMut.mutate(null)} disabled={photoMut.isPending} className="btn-danger btn-sm">
            <Trash2 size={15} /> {photoMut.isPending ? 'Removing…' : 'Remove photo'}
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500">JPG, PNG or WebP · up to 5 MB</p>
    </div>
  );
}
