import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Student } from '../../types';
import toast from 'react-hot-toast';
import { StudentPhotoEditor } from '../../components/StudentPhotoEditor';
import { formatChestNumber } from '../../lib/utils';

export function StudentProfile() {
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({ phone: '', email: '', date_of_birth: '', gender: '' });

  const { data: student, isLoading, isError, refetch } = useQuery({
    queryKey: ['my-profile'],
    queryFn: async () => (await api.get('/students/me')).data as Student
  });

  useEffect(() => {
    if (student) {
      setFormData({
        phone: student.phone || '',
        email: student.email || '',
        date_of_birth: student.date_of_birth || '',
        gender: student.gender || ''
      });
    }
  }, [student]);

  const updateMut = useMutation({
    mutationFn: (data: any) => api.put('/students/me', data),
    onSuccess: () => { 
      toast.success('Profile updated'); 
      queryClient.invalidateQueries({ queryKey: ['my-profile'] }); 
      setIsEditing(false); 
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Update failed')
  });

  if (isLoading) return <LoadingSpinner />;
  if (isError || !student) return (
    <div className="card text-center py-8 space-y-3 max-w-3xl mx-auto">
      <p className="text-red-600 font-medium">Failed to load profile.</p>
      <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <h2 className="text-2xl font-bold">My Profile</h2>
      
      <div className="card flex flex-col items-center py-6 sm:py-8">
        <StudentPhotoEditor
          studentName={student.name}
          photoUrl={student.photo_url}
          uploadPath="/students/me/photo"
          invalidateQueryKey={['my-profile']}
        />
        <h3 className="text-2xl font-bold">{student.name}</h3>
        <p className="text-gray-500 mb-4">{student.student_id}</p>
        <span className="inline-block px-4 py-1.5 bg-slate-900 text-white rounded-full font-mono font-bold text-lg tracking-widest shadow-sm">
          CHEST: {formatChestNumber(student.chest_number) || 'TBA'}
        </span>
      </div>

      <div className="card">
        <h3 className="font-bold text-lg mb-4 border-b pb-2">Academic Information</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div><p className="text-sm text-gray-500">Department / Course</p><p className="font-medium">{student.department_name || student.department_code} {student.branch_code ? `(${student.branch_code})` : ''} {student.division}</p></div>
          <div><p className="text-sm text-gray-500">PRN</p><p className="font-medium font-mono">{student.prn || '-'}</p></div>
          <div><p className="text-sm text-gray-500">Semester</p><p className="font-medium">Semester {student.semester || 1}</p></div>
        </div>
      </div>

      <div className="card">
        <div className="flex justify-between items-center border-b pb-2 mb-4">
          <h3 className="font-bold text-lg">Personal Information</h3>
          {!isEditing ? (
            <button type="button" onClick={() => setIsEditing(true)} className="btn-sm btn-secondary">Edit</button>
          ) : (
            <div className="flex gap-2">
              <button type="button" onClick={() => setIsEditing(false)} className="btn-sm text-gray-500 hover:text-gray-700">Cancel</button>
              <button type="button" onClick={() => updateMut.mutate(formData)} disabled={updateMut.isPending} className="btn-sm btn-primary">Save</button>
            </div>
          )}
        </div>
        
        {isEditing ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-gender" className="form-label">Gender</label>
              <select id="profile-gender" value={formData.gender} onChange={e => setFormData({...formData, gender: e.target.value})} className="form-input">
                <option value="">-- Select --</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="profile-dob" className="form-label">Date of Birth</label>
              <input id="profile-dob" type="date" value={formData.date_of_birth} onChange={e => setFormData({...formData, date_of_birth: e.target.value})} className="form-input" />
            </div>
            <div>
              <label htmlFor="profile-phone" className="form-label">Phone</label>
              <input id="profile-phone" type="tel" value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value})} className="form-input" />
            </div>
            <div>
              <label htmlFor="profile-email" className="form-label">Email</label>
              <input id="profile-email" type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} className="form-input" />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><p className="text-sm text-gray-500">Gender</p><p className="font-medium capitalize">{student.gender || '-'}</p></div>
            <div><p className="text-sm text-gray-500">Date of Birth</p><p className="font-medium">{student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString() : '-'}</p></div>
            <div><p className="text-sm text-gray-500">Phone</p><p className="font-medium">{student.phone || '-'}</p></div>
            <div><p className="text-sm text-gray-500">Email</p><p className="font-medium">{student.email || '-'}</p></div>
          </div>
        )}
      </div>
    </div>
  );
}
