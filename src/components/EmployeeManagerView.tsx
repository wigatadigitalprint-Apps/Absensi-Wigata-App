import { useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  Trash2,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { EmployeeDirectoryEntry, EmployeeProfile } from '../types/attendance';
import { VALIDATION_LIMITS } from '../types/attendance';
import { formatRupiah, sanitizeIdSegment } from '../utils/attendanceMath';

interface EmployeeManagerViewProps {
  currentUserUid: string;
  currentEmployee: EmployeeProfile;
  allEmployees: EmployeeProfile[];
  directoryEntries: EmployeeDirectoryEntry[];
  adminUids: Set<string>;
  isAdmin: boolean;
  onUpdated: (msg: string) => void;
}

function emailToInviteId(email: string): string {
  const clean = email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  return `emp_${clean}`.slice(0, 120);
}

export function EmployeeManagerView({
  currentUserUid,
  currentEmployee,
  allEmployees,
  directoryEntries,
  adminUids,
  isAdmin,
  onUpdated,
}: EmployeeManagerViewProps) {
  // Edit profil aktif
  const [editing, setEditing] = useState<EmployeeProfile | null>(null);
  const [fullName, setFullName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [department, setDepartment] = useState('');
  const [position, setPosition] = useState('');
  const [overtimeRate, setOvertimeRate] = useState('25000');
  const [saving, setSaving] = useState(false);

  // Form tambah / edit akun karyawan (Admin)
  const [addOpen, setAddOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EmployeeDirectoryEntry | null>(null);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newDept, setNewDept] = useState('Operasional');
  const [newPos, setNewPos] = useState('Staf');
  const [newRate, setNewRate] = useState('25000');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const startEdit = (emp: EmployeeProfile) => {
    setEditing(emp);
    setFullName(emp.fullName);
    setEmployeeCode(emp.employeeCode);
    setDepartment(emp.department);
    setPosition(emp.position);
    setOvertimeRate(String(emp.overtimeHourlyRate));
  };

  const openAddEmployee = () => {
    setEditingEntry(null);
    setNewName('');
    setNewEmail('');
    setNewCode(`EMP-${String(directoryEntries.length + allEmployees.length + 1).padStart(3, '0')}`);
    setNewDept('Operasional');
    setNewPos('Staf');
    setNewRate('25000');
    setAddError(null);
    setAddOpen(true);
  };

  const openEditDirectory = (entry: EmployeeDirectoryEntry) => {
    setEditingEntry(entry);
    setNewName(entry.fullName);
    setNewEmail(entry.email);
    setNewCode(entry.employeeCode);
    setNewDept(entry.department);
    setNewPos(entry.position);
    setNewRate(String(entry.overtimeHourlyRate));
    setAddError(null);
    setAddOpen(true);
  };

  const handleSaveEmployeeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      const nextName =
        fullName.trim().slice(0, VALIDATION_LIMITS.NAME_MAX) || editing.fullName;
      const nextCode =
        employeeCode.trim().slice(0, VALIDATION_LIMITS.CODE_MAX) || editing.employeeCode;
      const nextDept =
        department.trim().slice(0, VALIDATION_LIMITS.DEPARTMENT_MAX) || editing.department;
      const nextPos =
        position.trim().slice(0, VALIDATION_LIMITS.POSITION_MAX) || editing.position;
      const nextRate = Math.max(
        0,
        Math.min(10000000, Math.round(Number(overtimeRate) || 0))
      );

      const payload: Record<string, unknown> = {
        fullName: nextName,
        employeeCode: nextCode,
        department: nextDept,
        position: nextPos,
        updatedAt: serverTimestamp(),
      };

      if (isAdmin) {
        payload.overtimeHourlyRate = nextRate;
      }

      await updateDoc(doc(db, 'employees', editing.uid), payload).catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, `employees/${editing.uid}`)
      );

      // Sinkronkan juga jika ada entri di employeeDirectory
      if (isAdmin) {
        const matchingDir = directoryEntries.find(
          (d) =>
            d.linkedUid === editing.uid ||
            d.email.toLowerCase() === editing.email.toLowerCase()
        );
        if (matchingDir) {
          await updateDoc(doc(db, 'employeeDirectory', matchingDir.id), {
            fullName: nextName,
            employeeCode: nextCode,
            department: nextDept,
            position: nextPos,
            overtimeHourlyRate: nextRate,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      onUpdated(`Profil ${nextName} berhasil diperbarui.`);
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDirectoryEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setAddError(null);

    const emailClean = newEmail.trim().toLowerCase();
    const nameClean = newName.trim().slice(0, VALIDATION_LIMITS.NAME_MAX);
    const codeClean = sanitizeIdSegment(newCode.trim()) || 'EMP-001';
    const deptClean = newDept.trim().slice(0, VALIDATION_LIMITS.DEPARTMENT_MAX) || 'Operasional';
    const posClean = newPos.trim().slice(0, VALIDATION_LIMITS.POSITION_MAX) || 'Staf';
    const rateNum = Math.max(0, Math.min(10000000, Math.round(Number(newRate) || 25000)));

    if (!nameClean) return setAddError('Nama lengkap karyawan wajib diisi.');
    if (!emailClean || !emailClean.includes('@')) {
      return setAddError('Masukkan alamat email Google karyawan yang valid.');
    }

    setAdding(true);
    try {
      const inviteId = editingEntry ? editingEntry.id : emailToInviteId(emailClean);
      const linkedEmp = allEmployees.find(
        (emp) => emp.email.toLowerCase() === emailClean
      );

      if (editingEntry) {
        await updateDoc(doc(db, 'employeeDirectory', inviteId), {
          fullName: nameClean,
          employeeCode: codeClean,
          department: deptClean,
          position: posClean,
          overtimeHourlyRate: rateNum,
          status: linkedEmp ? 'active' : editingEntry.status,
          linkedUid: linkedEmp ? linkedEmp.uid : editingEntry.linkedUid,
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `employeeDirectory/${inviteId}`)
        );

        if (linkedEmp) {
          await updateDoc(doc(db, 'employees', linkedEmp.uid), {
            fullName: nameClean,
            employeeCode: codeClean,
            department: deptClean,
            position: posClean,
            overtimeHourlyRate: rateNum,
            updatedAt: serverTimestamp(),
          }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `employees/${linkedEmp.uid}`)
          );
        }

        onUpdated(`Akun karyawan ${nameClean} diperbarui.`);
      } else {
        await setDoc(doc(db, 'employeeDirectory', inviteId), {
          fullName: nameClean,
          email: emailClean.slice(0, 160),
          employeeCode: codeClean,
          department: deptClean,
          position: posClean,
          overtimeHourlyRate: rateNum,
          status: linkedEmp ? 'active' : 'invited',
          linkedUid: linkedEmp ? linkedEmp.uid : '',
          createdBy: currentUserUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `employeeDirectory/${inviteId}`)
        );

        if (linkedEmp) {
          await updateDoc(doc(db, 'employees', linkedEmp.uid), {
            fullName: nameClean,
            employeeCode: codeClean,
            department: deptClean,
            position: posClean,
            overtimeHourlyRate: rateNum,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }

        onUpdated(
          `Akun karyawan ${nameClean} (${emailClean}) ditambahkan. Karyawan dapat langsung login dengan akun Google tersebut.`
        );
      }
      setAddOpen(false);
    } finally {
      setAdding(false);
    }
  };

  const handleDeleteDirectory = async (entry: EmployeeDirectoryEntry) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'employeeDirectory', entry.id));
      onUpdated(`Akun undangan ${entry.fullName} dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `employeeDirectory/${entry.id}`);
    }
  };

  const handleToggleAdmin = async (emp: EmployeeProfile) => {
    if (!isAdmin || emp.email === BOOTSTRAP_ADMIN_EMAIL) return;
    const isCurrentlyAdmin = adminUids.has(emp.uid);
    try {
      if (isCurrentlyAdmin) {
        await deleteDoc(doc(db, 'admins', emp.uid));
        onUpdated(`Akses Admin untuk ${emp.fullName} dicabut.`);
      } else {
        await setDoc(doc(db, 'admins', emp.uid), {
          email: emp.email,
          addedBy: currentUserUid,
          createdAt: serverTimestamp(),
        });
        onUpdated(`${emp.fullName} dijadikan Admin.`);
      }
    } catch (err) {
      handleFirestoreError(
        err,
        isCurrentlyAdmin ? OperationType.DELETE : OperationType.CREATE,
        `admins/${emp.uid}`
      );
    }
  };

  const listToShow = isAdmin ? allEmployees : [currentEmployee];
  const pendingInvites = isAdmin
    ? directoryEntries.filter(
        (d) =>
          !allEmployees.some(
            (e) => e.email.toLowerCase() === d.email.toLowerCase()
          )
      )
    : [];

  return (
    <div className="space-y-6">
      {/* Header Aksi Admin */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Manajemen Akun Karyawan (Admin)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tambahkan akun Google karyawan, atur ID/NIK, divisi, serta tarif lembur per jam. Perubahan tersinkron otomatis secara realtime.
            </p>
          </div>
          <button
            type="button"
            onClick={openAddEmployee}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>Tambah Akun Karyawan</span>
          </button>
        </div>
      )}

      {/* Form Tambah / Edit Akun Karyawan */}
      {addOpen && isAdmin && (
        <form
          onSubmit={handleSaveDirectoryEntry}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              {editingEntry ? 'Edit Akun Karyawan' : 'Tambah Akun Karyawan Baru'}
            </h3>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {addError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {addError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Lengkap Karyawan
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Contoh: Budi Santoso"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email Google Karyawan
              </label>
              <input
                type="email"
                required
                disabled={!!editingEntry}
                maxLength={160}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="karyawan@gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                ID / NIK Karyawan
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="EMP-002"
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Divisi / Departemen
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jabatan
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={newPos}
                onChange={(e) => setNewPos(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tarif Lembur (Rp / Jam)
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={newRate}
                onChange={(e) => setNewRate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Saat karyawan membuka aplikasi di HP dan masuk menggunakan email Google di atas, profil, ID karyawan, dan tarif lemburnya langsung aktif otomatis.
          </p>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-xl hover:bg-slate-200 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={adding}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {adding ? 'Menyimpan...' : editingEntry ? 'Simpan Perubahan' : 'Tambahkan Karyawan'}
            </button>
          </div>
        </form>
      )}

      {/* Form Edit Profil Aktif */}
      {editing && (
        <form
          onSubmit={handleSaveEmployeeEdit}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              Edit Data Karyawan · {editing.email}
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Lengkap
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                ID / NIK Karyawan
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={employeeCode}
                onChange={(e) => setEmployeeCode(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Divisi / Departemen
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jabatan
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            {isAdmin && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tarif Lembur Dasar (Rp / Jam)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={overtimeRate}
                  onChange={(e) => setOvertimeRate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-xl hover:bg-slate-200 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </form>
      )}

      {/* Daftar Karyawan Aktif */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <UserCog className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              {isAdmin ? 'Akun Karyawan Aktif (Realtime)' : 'Profil Karyawan Saya'}
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {listToShow.length} akun aktif
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Nama & Email</th>
                <th className="py-3 px-4">ID Karyawan</th>
                <th className="py-3 px-4">Divisi & Jabatan</th>
                <th className="py-3 px-4">Peran</th>
                <th className="py-3 px-4 text-right">Tarif Lembur/Jam</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {listToShow.map((emp) => {
                const isRootAdmin = emp.email === BOOTSTRAP_ADMIN_EMAIL;
                const isEmpAdmin = isRootAdmin || adminUids.has(emp.uid);
                return (
                  <tr key={emp.uid} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">{emp.fullName}</span>
                        {emp.uid === currentEmployee.uid && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                        )}
                      </div>
                      <p className="text-xs text-slate-500">{emp.email}</p>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-800">
                      {emp.employeeCode}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {emp.department} · {emp.position}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {isEmpAdmin ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>{isRootAdmin ? 'Admin Utama' : 'Admin'}</span>
                        </span>
                      ) : (
                        <span className="text-slate-600">Karyawan</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatRupiah(emp.overtimeHourlyRate)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => startEdit(emp)}
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                      >
                        Ubah
                      </button>
                      {isAdmin && !isRootAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleAdmin(emp)}
                          className="ml-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                        >
                          {adminUids.has(emp.uid) ? 'Cabut Admin' : 'Jadikan Admin'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daftar Karyawan yang Sudah Ditambahkan Admin (Menunggu Login Pertama) */}
      {isAdmin && pendingInvites.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Akun Ditambahkan (Menunggu Karyawan Login Google)
              </h3>
            </div>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {pendingInvites.length} akun
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Nama & Email</th>
                  <th className="py-3 px-4">ID Karyawan</th>
                  <th className="py-3 px-4">Divisi & Jabatan</th>
                  <th className="py-3 px-4 text-right">Tarif Lembur/Jam</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {pendingInvites.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{entry.fullName}</p>
                      <p className="text-xs text-slate-500">{entry.email}</p>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-800">
                      {entry.employeeCode}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {entry.department} · {entry.position}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatRupiah(entry.overtimeHourlyRate)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditDirectory(entry)}
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDirectory(entry)}
                        aria-label={`Hapus akun ${entry.fullName}`}
                        className="ml-1 p-1.5 text-slate-400 hover:text-red-600 cursor-pointer align-middle"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
