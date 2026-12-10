import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CalendarDays,
  Clock,
  FileSpreadsheet,
  LogIn,
  LogOut,
  MapPin,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import type {
  AttendanceRecord,
  EmployeeDirectoryEntry,
  EmployeeProfile,
  Workplace,
} from './types/attendance';
import { VALIDATION_LIMITS } from './types/attendance';
import { getLocalDateKey, getLocalMonthKey } from './utils/attendanceMath';
import { ErrorBoundary } from './components/ErrorBoundary';
import { QrScannerCard } from './components/QrScannerCard';
import { MonthlyRecapView } from './components/MonthlyRecapView';
import { WeeklyOvertimeView } from './components/WeeklyOvertimeView';
import { WorkplaceQrManager } from './components/WorkplaceQrManager';
import { EmployeeManagerView } from './components/EmployeeManagerView';
import { RealtimeTodayPanel } from './components/RealtimeTodayPanel';
import { OfficeQrShowcase } from './components/OfficeQrShowcase';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

type AppTab = 'scan' | 'monthly' | 'weekly' | 'workplaces' | 'employees';

function AttendanceAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [employee, setEmployee] = useState<EmployeeProfile | null>(null);
  const [allEmployees, setAllEmployees] = useState<EmployeeProfile[]>([]);
  const [directoryEntries, setDirectoryEntries] = useState<EmployeeDirectoryEntry[]>([]);
  const [adminUids, setAdminUids] = useState<Set<string>>(new Set());
  const [workplaces, setWorkplaces] = useState<Workplace[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [todayAllRecords, setTodayAllRecords] = useState<AttendanceRecord[]>([]);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('scan');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getLocalMonthKey());
  const [loadingRecords, setLoadingRecords] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const todayDateKey = getLocalDateKey();
  const autoProvisionedQrRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }, []);

  // 1. Auth readiness gate & sinkronisasi profil karyawan (+ klaim undangan admin)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        setIsAdmin(false);
        setEmployee(null);
        setAllEmployees([]);
        setDirectoryEntries([]);
        setAdminUids(new Set());
        setWorkplaces([]);
        setRecords([]);
        setTodayAllRecords([]);
        setTodayRecord(null);
        setAuthReady(true);
        return;
      }

      try {
        const userEmail = (firebaseUser.email || '').toLowerCase();

        // Cek status admin (Wigata bootstrap admin atau dokumen /admins/{uid})
        let adminFlag =
          userEmail === BOOTSTRAP_ADMIN_EMAIL &&
          firebaseUser.emailVerified === true;
        if (!adminFlag) {
          const adminDoc = await getDoc(doc(db, 'admins', firebaseUser.uid)).catch(
            () => null
          );
          if (adminDoc && adminDoc.exists()) {
            adminFlag = true;
          }
        }
        setIsAdmin(adminFlag);

        // Cek apakah admin sudah menambahkan email karyawan ini di employeeDirectory
        let matchedInvite: EmployeeDirectoryEntry | null = null;
        if (userEmail) {
          try {
            const invSnap = await getDocs(
              query(
                collection(db, 'employeeDirectory'),
                where('email', '==', userEmail),
                limit(1)
              )
            );
            if (!invSnap.empty) {
              const d = invSnap.docs[0];
              matchedInvite = {
                id: d.id,
                ...(d.data() as Omit<EmployeeDirectoryEntry, 'id'>),
              };
            }
          } catch {
            // Abaikan jika belum ada entri undangan
          }
        }

        // Ambil atau buat profil karyawan
        const empRef = doc(db, 'employees', firebaseUser.uid);
        let empSnap;
        try {
          empSnap = await getDoc(empRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `employees/${firebaseUser.uid}`);
        }

        if (empSnap && empSnap.exists()) {
          const existingData = empSnap.data() as Omit<EmployeeProfile, 'uid'>;
          const resolvedRate =
            matchedInvite && matchedInvite.overtimeHourlyRate > 0
              ? matchedInvite.overtimeHourlyRate
              : existingData.overtimeHourlyRate;
          setEmployee({
            uid: empSnap.id,
            ...existingData,
            overtimeHourlyRate: resolvedRate,
          });
        } else {
          const fallbackName = (
            matchedInvite?.fullName ||
            firebaseUser.displayName ||
            firebaseUser.email?.split('@')[0] ||
            'Karyawan'
          ).slice(0, VALIDATION_LIMITS.NAME_MAX);

          const newEmp: Omit<EmployeeProfile, 'createdAt' | 'updatedAt'> = {
            uid: firebaseUser.uid,
            fullName: fallbackName,
            email: (firebaseUser.email || '').slice(0, 160),
            employeeCode:
              matchedInvite?.employeeCode ||
              `EMP-${firebaseUser.uid.slice(0, 6).toUpperCase()}`,
            department: matchedInvite?.department || 'Operasional',
            position:
              matchedInvite?.position || (adminFlag ? 'Administrator HR' : 'Staf'),
            overtimeHourlyRate: VALIDATION_LIMITS.DEFAULT_OVERTIME_RATE,
          };

          try {
            await setDoc(empRef, {
              ...newEmp,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `employees/${firebaseUser.uid}`);
          }

          setEmployee({
            ...newEmp,
            overtimeHourlyRate:
              matchedInvite?.overtimeHourlyRate ?? newEmp.overtimeHourlyRate,
          });
        }

        // Hubungkan akun ke undangan employeeDirectory jika masih berstatus 'invited'
        if (matchedInvite && matchedInvite.status === 'invited') {
          try {
            await updateDoc(doc(db, 'employeeDirectory', matchedInvite.id), {
              linkedUid: firebaseUser.uid,
              status: 'active',
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Tidak kritis jika sudah dihubungkan
          }
        }
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  // 2. Listener realtime profil karyawan sendiri (agar perubahan dari Admin langsung terbaca)
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = onSnapshot(
      doc(db, 'employees', user.uid),
      (snap) => {
        if (snap.exists()) {
          setEmployee((prev) => {
            const data = snap.data() as Omit<EmployeeProfile, 'uid'>;
            return {
              uid: snap.id,
              ...data,
              overtimeHourlyRate: data.overtimeHourlyRate || prev?.overtimeHourlyRate || 25000,
            };
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `employees/${user.uid}`);
      }
    );
    return unsub;
  }, [authReady, user]);

  // 3. Listener realtime catatan absensi hari ini milik user sendiri
  useEffect(() => {
    if (!authReady || !user) return;
    const docId = `${user.uid}_${todayDateKey}`;
    const docRef = doc(db, 'attendanceRecords', docId);

    const unsub = onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          setTodayRecord({
            id: snap.id,
            ...(snap.data() as Omit<AttendanceRecord, 'id'>),
          });
        } else {
          setTodayRecord(null);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `attendanceRecords/${docId}`);
      }
    );
    return unsub;
  }, [authReady, user, todayDateKey]);

  // 4. Listener realtime QR utama kantor (cukup 1 QR yang dibuat Admin)
  useEffect(() => {
    if (!authReady || !user) return;
    const wpQuery = isAdmin
      ? query(collection(db, 'workplaces'), limit(50))
      : query(
          collection(db, 'workplaces'),
          where('isActive', '==', true),
          limit(50)
        );

    const unsub = onSnapshot(
      wpQuery,
      (snap) => {
        const list: Workplace[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Workplace, 'id'>),
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'id'));
        setWorkplaces(list);

        // Jika Admin masuk dan belum ada 1 QR pun, otomatis buatkan 1 QR utama Wigata Present
        if (isAdmin && list.length === 0 && !autoProvisionedQrRef.current) {
          autoProvisionedQrRef.current = true;
          const mainQrId = 'wigata_main_qr';
          const randomToken = `WIGATA_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
          setDoc(doc(db, 'workplaces', mainQrId), {
            name: 'Kantor Wigata Present',
            address: 'Lokasi Kerja Utama',
            latitude: -6.2088,
            longitude: 106.8456,
            radiusMeters: 150,
            qrToken: randomToken,
            shiftStart: '08:00',
            shiftEnd: '17:00',
            lateGraceMinutes: 15,
            overtimeThresholdMinutes: 15,
            overtimeHourlyRate: 25000,
            overtimeMode: 'depnaker',
            requireGpsRadius: false,
            isActive: true,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {
            autoProvisionedQrRef.current = false;
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'workplaces');
      }
    );
    return unsub;
  }, [authReady, user, isAdmin]);

  // 5. Listener realtime daftar karyawan, direktori akun tambahan & admin (khusus Admin)
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;

    const unsubEmployees = onSnapshot(
      query(collection(db, 'employees'), limit(200)),
      (snap) => {
        const list: EmployeeProfile[] = snap.docs.map((d) => ({
          uid: d.id,
          ...(d.data() as Omit<EmployeeProfile, 'uid'>),
        }));
        list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
        setAllEmployees(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'employees');
      }
    );

    const unsubDirectory = onSnapshot(
      query(collection(db, 'employeeDirectory'), limit(200)),
      (snap) => {
        const list: EmployeeDirectoryEntry[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<EmployeeDirectoryEntry, 'id'>),
        }));
        list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
        setDirectoryEntries(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'employeeDirectory');
      }
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => {
        setAdminUids(new Set(snap.docs.map((d) => d.id)));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'admins');
      }
    );

    return () => {
      unsubEmployees();
      unsubDirectory();
      unsubAdmins();
    };
  }, [authReady, user, isAdmin]);

  // 6. Listener realtime catatan absensi bulan terpilih (Admin = semua karyawan, Karyawan = pribadi)
  useEffect(() => {
    if (!authReady || !user) return;
    setLoadingRecords(true);

    const q = isAdmin
      ? query(
          collection(db, 'attendanceRecords'),
          where('monthKey', '==', selectedMonth),
          limit(500)
        )
      : query(
          collection(db, 'attendanceRecords'),
          where('userId', '==', user.uid),
          limit(300)
        );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: AttendanceRecord[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AttendanceRecord, 'id'>),
          }))
          .filter((r) => r.monthKey === selectedMonth);
        setRecords(list);
        setLoadingRecords(false);
      },
      (err) => {
        setLoadingRecords(false);
        handleFirestoreError(err, OperationType.LIST, 'attendanceRecords');
      }
    );

    return unsub;
  }, [authReady, user, isAdmin, selectedMonth]);

  // 7. Listener realtime khusus kehadiran hari ini seluruh karyawan (khusus Admin)
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    const qToday = query(
      collection(db, 'attendanceRecords'),
      where('dateKey', '==', todayDateKey),
      limit(200)
    );
    const unsub = onSnapshot(
      qToday,
      (snap) => {
        const list: AttendanceRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceRecord, 'id'>),
        }));
        setTodayAllRecords(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'attendanceRecords');
      }
    );
    return unsub;
  }, [authReady, user, isAdmin, todayDateKey]);

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan Google. Pastikan pop-up diizinkan oleh browser.'
      );
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 mx-auto rounded-xl bg-blue-700 text-white flex items-center justify-center font-bold">
            WP
          </div>
          <p className="text-sm text-slate-600">Memuat aplikasi absensi...</p>
        </div>
      </div>
    );
  }

  if (!user || !employee) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-6">
        <header className="max-w-6xl w-full mx-auto flex items-center justify-between gap-8 py-2">
          <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Wigata Present
          </span>
          <button
            type="button"
            onClick={handleLogin}
            className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Masuk
          </button>
        </header>

        <main className="max-w-5xl w-full mx-auto my-auto py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]">
              Absensi QR Code & GPS Akurat Tanpa Foto Selfie
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Scan QR di lokasi kerja untuk mencatat jam berangkat dan jam pulang dengan validasi radius GPS. Pantau kehadiran karyawan secara realtime, rekap laporan bulanan, lembur mingguan, dan export Excel otomatis.
            </p>

            {authError && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {authError}
              </div>
            )}

            <div className="pt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleLogin}
                className="min-h-[48px] inline-flex items-center gap-3 px-6 py-3 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                <span>Masuk dengan Akun Google</span>
              </button>
              <PWAInstallButton />
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs text-slate-500">Alur Absensi di Tempat Kerja</p>
                <p className="text-2xl font-bold font-mono-tabular text-slate-900 mt-0.5">
                  08:00 · 17:00
                </p>
              </div>
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <QrCode className="w-6 h-6" />
              </div>
            </div>

            <div className="space-y-4 text-sm">
              <div className="flex items-start gap-3">
                <QrCode className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-slate-900">1. Scan QR Jam Berangkat & Pulang</p>
                  <p className="text-xs text-slate-500">
                    Cukup scan kode QR kantor menggunakan kamera ponsel atau komputer.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-slate-900">2. Validasi Radius GPS Otomatis</p>
                  <p className="text-xs text-slate-500">
                    Jarak lokasi dihitung presisi terhadap koordinat kantor aktif.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                <div>
                  <p className="font-semibold text-slate-900">3. Pantauan Realtime & Export Excel</p>
                  <p className="text-xs text-slate-500">
                    Admin memantau absen masuk/pulang realtime, rekap bulanan, dan lembur mingguan.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </main>

        <footer className="max-w-6xl w-full mx-auto text-xs text-slate-400 py-2">
          Wigata Present · Sistem Absensi QR Code, Geofence GPS & Rekap Lembur
        </footer>
      </div>
    );
  }

  const navItems: { id: AppTab; label: string; icon: typeof QrCode }[] = [
    { id: 'scan', label: 'Absen QR', icon: QrCode },
    { id: 'monthly', label: 'Rekap Bulan', icon: CalendarDays },
    { id: 'weekly', label: 'Lembur Minggu', icon: Clock },
    ...(isAdmin
      ? [{ id: 'workplaces' as AppTab, label: 'QR Admin', icon: QrCode }]
      : []),
    { id: 'employees', label: isAdmin ? 'Karyawan' : 'Profil', icon: Users },
  ];

  const activeTitle =
    navItems.find((item) => item.id === activeTab)?.label || 'Absen QR';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 bg-white border-r border-slate-200 p-5 justify-between no-print">
        <div className="space-y-8">
          <div className="px-2">
            <span className="text-xl font-bold tracking-tight text-slate-900">
              Wigata Present
            </span>
          </div>

          <nav className="space-y-1" aria-label="Menu utama">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {employee.fullName}
            </p>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">
              {isAdmin ? 'Admin Wigata' : 'Karyawan'} · {employee.employeeCode}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      {/* Konten Utama */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-8">
        {/* Top Bar Kontekstual */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="lg:hidden text-base font-bold text-slate-900 whitespace-nowrap shrink-0">
              Wigata Present
            </span>
            <span className="lg:hidden text-slate-300" aria-hidden="true">
              /
            </span>
            <h1 className="text-sm lg:text-base font-semibold text-slate-900 truncate">
              {activeTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton compact />
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
              {isAdmin && <ShieldCheck className="w-3.5 h-3.5 text-blue-700" />}
              <span>{employee.email}</span>
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden p-2 text-slate-500 hover:text-red-600 cursor-pointer"
              aria-label="Keluar"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Notifikasi Toast */}
        {toast && (
          <div className="max-w-6xl w-full mx-auto px-4 lg:px-8 pt-4 no-print">
            <div className="p-3.5 rounded-xl bg-slate-900 text-white text-xs sm:text-sm flex items-center justify-between gap-3">
              <span>{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-400 hover:text-white text-xs cursor-pointer shrink-0"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {/* Viewport Konten */}
        <main className="max-w-6xl w-full mx-auto px-4 lg:px-8 py-6 space-y-6">
          {activeTab === 'scan' && (
            <>
              {isAdmin && (
                <OfficeQrShowcase
                  workplaces={workplaces}
                  currentUserUid={user.uid}
                  onOpenManageWorkplaces={() => setActiveTab('workplaces')}
                  onCreatedWorkplace={(msg) => showToast(msg)}
                />
              )}
              {isAdmin && (
                <RealtimeTodayPanel
                  todayRecords={todayAllRecords}
                  allEmployees={allEmployees}
                  directoryEntries={directoryEntries}
                  todayDateKey={todayDateKey}
                />
              )}
              <QrScannerCard
                employee={employee}
                workplaces={workplaces}
                todayRecord={todayRecord}
                isAdmin={isAdmin}
                onOpenWorkplaceSetup={() => setActiveTab('workplaces')}
                onScanCompleted={(msg) => {
                  showToast(msg);
                }}
              />
            </>
          )}

          {activeTab === 'monthly' && (
            <>
              {isAdmin && (
                <RealtimeTodayPanel
                  todayRecords={todayAllRecords}
                  allEmployees={allEmployees}
                  directoryEntries={directoryEntries}
                  todayDateKey={todayDateKey}
                />
              )}
              <MonthlyRecapView
                monthKey={selectedMonth}
                onMonthChange={setSelectedMonth}
                records={records}
                loading={loadingRecords}
                isAdmin={isAdmin}
                onDeletedRecord={() => {
                  showToast('Catatan absensi dihapus.');
                }}
              />
            </>
          )}

          {activeTab === 'weekly' && (
            <WeeklyOvertimeView
              monthKey={selectedMonth}
              onMonthChange={setSelectedMonth}
              records={records}
              loading={loadingRecords}
              isAdmin={isAdmin}
            />
          )}

          {activeTab === 'workplaces' && isAdmin && (
            <WorkplaceQrManager
              workplaces={workplaces}
              currentUserUid={user.uid}
              currentEmployee={employee}
              onChanged={(msg) => {
                showToast(msg);
              }}
            />
          )}

          {activeTab === 'employees' && (
            <EmployeeManagerView
              currentUserUid={user.uid}
              currentEmployee={employee}
              allEmployees={allEmployees}
              directoryEntries={directoryEntries}
              adminUids={adminUids}
              isAdmin={isAdmin}
              onUpdated={(msg) => {
                showToast(msg);
              }}
            />
          )}
        </main>
      </div>

      {/* Bottom Tab Bar Mobile (Thumb-zone navigation <= 15% tinggi viewport) */}
      <nav
        aria-label="Navigasi seluler"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-flow-col auto-cols-fr items-center no-print"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-1 px-1 transition-colors cursor-pointer ${
                active ? 'text-blue-700 font-semibold' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] tracking-tight truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AttendanceAppShell />
    </ErrorBoundary>
  );
}
