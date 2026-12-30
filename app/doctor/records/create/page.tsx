'use client';
import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
   getEligiblePatientsForMedicalRecord,
   getInitialCreateData,
   createDoctorMedicalRecord,
} from '@/app/doctor/records/create/actions';
import {
   ArrowLeft,
   Search,
   X,
   Save,
   User,
   Activity,
   Stethoscope,
   FileText,
   CalendarClock,
   AlertTriangle,
   RefreshCw,
   Users,
   Clock,
   CalendarCheck,
   ArrowRightLeft,
} from 'lucide-react';
import DoctorSidebar from '@/app/doctor/Sidebar';
import DoctorAccount from '@/components/DoctorAccount';
import PatientAvatar from '@/components/PatientAvatar';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';
import {
   BLOOD_TYPE_OPTIONS,
   getRhFactorShortLabel,
   normalizeBloodTypeInput,
} from '@/lib/blood-type';

type DoctorHeaderInfo = {
   name: string;
   specialty: string | null;
};

type EligibleCandidate = {
   appointmentId: number;
   appointmentCode: string;
   bookingDate: string;
   bookingTime: string;
   status: string;
   rawStatus: string;
   reason: string;
   patientId: number;
   patientCode: string;
   patientName: string;
   gender: string;
   dob: string;
   phone: string;
   canSelect: boolean;
   blockReason: string | null;
};

type InitialCreateData = {
   doctor: DoctorHeaderInfo;
   patient: {
      id: number;
      code: string;
      name: string;
      dob: string;
      age: string;
      gender: string;
      phone: string;
      address: string;
      bloodType: string;
      allergies: string;
      insurance: string;
      medicalHistory: string;
   };
   canCreateRecord: boolean;
   blockReason: string | null;
   appointment: {
      id: number;
      appointmentCode: string | null;
      bookingDate: string;
      bookingTime: string;
      status: string;
      reason: string;
   } | null;
   latestExamination: {
      symptoms: string;
      medicalHistory: string;
      clinicalExam: string;
      diagnosis: string;
      secondaryDiagnosis: string;
      treatment: string;
      notes: string;
   } | null;
};

function DoctorMedicalRecordCreateShellFallback() {
   return (
      <div className="min-h-screen flex bg-[#FAFAFA] font-sans text-gray-800">
         <DoctorSidebar activePage="records" />
         <main className="flex-1 flex flex-col h-screen overflow-hidden">
            <header className="bg-white border-b border-gray-100 shrink-0 z-30 px-8 py-4 flex items-center justify-between sticky top-0">
               <div>
                  <h1 className="text-xl font-bold text-gray-900 leading-none mb-1.5">Tạo hồ sơ bệnh án</h1>
                  <div className="text-[13px] text-gray-500">Đang tải dữ liệu...</div>
               </div>
               <DoctorAccount />
            </header>
            <div className="flex-1 flex items-center justify-center">
               <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
            </div>
         </main>
      </div>
   );
}

function DoctorMedicalRecordCreateContent() {
   const router = useRouter();
   const searchParams = useSearchParams();

   const rawPatientId = searchParams.get('patientId');
   const parsedPatientId = rawPatientId ? parseInt(rawPatientId, 10) : 0;
   const patientId = Number.isSafeInteger(parsedPatientId) && parsedPatientId > 0 ? parsedPatientId : 0;

   const rawAppointmentId = searchParams.get('appointmentId');
   const parsedAppointmentId = rawAppointmentId ? parseInt(rawAppointmentId, 10) : NaN;
   const appointmentId = Number.isSafeInteger(parsedAppointmentId) && parsedAppointmentId > 0 ? parsedAppointmentId : undefined;

   const currentPatientKey = patientId > 0 ? `${patientId}:${appointmentId ?? ''}` : '';

   const [loadedPatientKey, setLoadedPatientKey] = useState('');
   const [patientError, setPatientError] = useState('');
   const [eligibleError, setEligibleError] = useState('');
   const [isSubmitting, setIsSubmitting] = useState(false);
   const [initData, setInitData] = useState<InitialCreateData | null>(null);
   const [eligibleData, setEligibleData] = useState<{
      doctor: DoctorHeaderInfo;
      candidates: EligibleCandidate[];
   } | null>(null);
   const [candidateSearch, setCandidateSearch] = useState('');
   const [eligibleReloadTick, setEligibleReloadTick] = useState(0);
   const [loadedEligibleTick, setLoadedEligibleTick] = useState(-1);

   // Form State
   const [reason, setReason] = useState('');
   const [symptoms, setSymptoms] = useState('');
   const [medicalHistory, setMedicalHistory] = useState('');
   const [bloodPressure, setBloodPressure] = useState('');
   const [heartRate, setHeartRate] = useState('');
   const respiratoryRate = '';
   const [temperature, setTemperature] = useState('');
   const [spO2, setSpO2] = useState('');
   const [weight, setWeight] = useState('');
   const [height, setHeight] = useState('');
   const [bloodType, setBloodType] = useState('');
   const [clinicalExam, setClinicalExam] = useState('');
   const [diagnosis, setDiagnosis] = useState('');
   const [secondaryDiagnosis, setSecondaryDiagnosis] = useState('');
   const [treatment, setTreatment] = useState('');
   const [notes, setNotes] = useState('');
   const [followUpDate, setFollowUpDate] = useState('');
   const [followUpTime, setFollowUpTime] = useState('');
   const [followUpReason, setFollowUpReason] = useState('');

   const resetFormFields = () => {
      setReason('');
      setSymptoms('');
      setMedicalHistory('');
      setBloodPressure('');
      setHeartRate('');
      setTemperature('');
      setSpO2('');
      setWeight('');
      setHeight('');
      setBloodType('');
      setClinicalExam('');
      setDiagnosis('');
      setSecondaryDiagnosis('');
      setTreatment('');
      setNotes('');
      setFollowUpDate('');
      setFollowUpTime('');
      setFollowUpReason('');
   };

   // Tải danh sách bệnh nhân đủ điều kiện ngay trong trang khi chưa chọn bệnh nhân
   useEffect(() => {
      if (patientId > 0) return;

      let cancelled = false;
      const fetchEligible = async () => {
         try {
            const res = await getEligiblePatientsForMedicalRecord();
            if (cancelled) return;
            if (res.success && res.data) {
               setEligibleData(res.data);
               setEligibleError('');
            } else {
               setEligibleError(res.message || 'Không thể tải danh sách bệnh nhân chờ khám.');
            }
         } catch {
            if (!cancelled) {
               setEligibleError('Không thể tải danh sách bệnh nhân chờ khám.');
            }
         } finally {
            if (!cancelled) {
               setLoadedEligibleTick(eligibleReloadTick);
            }
         }
      };

      fetchEligible();
      return () => {
         cancelled = true;
      };
   }, [patientId, eligibleReloadTick]);

   // Tải thông tin bệnh nhân & lượt khám khi đã chọn bệnh nhân
   useEffect(() => {
      if (!patientId) return;

      let cancelled = false;
      const fetchInit = async () => {
         try {
            const res = await getInitialCreateData(patientId, appointmentId);
            if (cancelled) return;

            resetFormFields();

            if (res.success && res.data) {
               setInitData(res.data);
               setPatientError('');
               setBloodType(normalizeBloodTypeInput(res.data.patient?.bloodType));
               if (res.data.appointment?.reason && res.data.appointment.reason !== 'Khám tổng quát') {
                  setReason(res.data.appointment.reason);
               }

               if (res.data.latestExamination) {
                  if (res.data.latestExamination.symptoms) setSymptoms(res.data.latestExamination.symptoms);
                  if (res.data.latestExamination.medicalHistory) setMedicalHistory(res.data.latestExamination.medicalHistory);
                  if (res.data.latestExamination.clinicalExam) setClinicalExam(res.data.latestExamination.clinicalExam);
                  if (res.data.latestExamination.diagnosis) setDiagnosis(res.data.latestExamination.diagnosis);
                  if (res.data.latestExamination.secondaryDiagnosis) setSecondaryDiagnosis(res.data.latestExamination.secondaryDiagnosis);
                  if (res.data.latestExamination.treatment) setTreatment(res.data.latestExamination.treatment);
                  if (res.data.latestExamination.notes) setNotes(res.data.latestExamination.notes);
               } else if (res.data.patient?.medicalHistory && res.data.patient.medicalHistory !== 'Không có') {
                  setMedicalHistory(res.data.patient.medicalHistory);
               }
            } else {
               setInitData(null);
               setPatientError(res.message || 'Không tìm thấy thông tin bệnh nhân.');
            }
         } catch {
            if (!cancelled) {
               setInitData(null);
               setPatientError('Lỗi tải dữ liệu hồ sơ bệnh án.');
            }
         } finally {
            if (!cancelled) {
               setLoadedPatientKey(currentPatientKey);
            }
         }
      };

      fetchInit();
      return () => {
         cancelled = true;
      };
   }, [patientId, appointmentId, currentPatientKey]);

   const isLoadingEligible = patientId === 0 && loadedEligibleTick !== eligibleReloadTick;
   const isLoadingPatient = patientId > 0 && loadedPatientKey !== currentPatientKey;
   const activeInitData = loadedPatientKey === currentPatientKey ? initData : null;
   const activePatientError = loadedPatientKey === currentPatientKey ? patientError : '';

   const canCreateRecord = activeInitData?.canCreateRecord !== false;
   const doctorHeaderInfo = activeInitData?.doctor || eligibleData?.doctor || null;

   const handleSelectCandidate = (candidatePatientId: number, candidateAppointmentId?: number) => {
      resetFormFields();
      const params = new URLSearchParams({ patientId: String(candidatePatientId) });
      if (candidateAppointmentId) {
         params.set('appointmentId', String(candidateAppointmentId));
      }
      router.replace(`/doctor/records/create?${params.toString()}`, { scroll: false });
   };

   const handleChangePatient = () => {
      resetFormFields();
      setEligibleReloadTick((tick) => tick + 1);
      router.replace('/doctor/records/create', { scroll: false });
   };

   const handleSave = async (completeExam = true) => {
      if (!canCreateRecord) {
         alert(activeInitData?.blockReason || 'Bệnh nhân không có lượt khám hợp lệ với bạn để tạo hồ sơ bệnh án.');
         return;
      }
      setIsSubmitting(true);
      const data = {
         patientId,
         appointmentId: appointmentId || activeInitData?.appointment?.id,
         reason,
         symptoms,
         medicalHistory,
         clinicalExam,
         diagnosis,
         secondaryDiagnosis,
         treatment,
         notes,
         followUpDate,
         followUpTime,
         followUpReason,
         completeExam,
         vitals: { bloodPressure, heartRate, respiratoryRate, temperature, spO2, weight, height, bloodType },
      };
      const res = await createDoctorMedicalRecord(data);
      setIsSubmitting(false);
      if (res.success) {
         notifyNotificationsUpdated();
         router.replace('/doctor/records/detail?id=' + res.data?.examinationId);
      } else {
         alert(res.message || 'Lỗi');
      }
   };

   const normalizedSearch = candidateSearch.trim().toLowerCase();
   const filteredCandidates = (eligibleData?.candidates || []).filter((candidate) => {
      if (!normalizedSearch) return true;
      return (
         candidate.patientName.toLowerCase().includes(normalizedSearch) ||
         candidate.patientCode.toLowerCase().includes(normalizedSearch) ||
         candidate.phone.toLowerCase().includes(normalizedSearch) ||
         candidate.appointmentCode.toLowerCase().includes(normalizedSearch)
      );
   });

   return (
      <div className="min-h-screen flex bg-[#FAFAFA] font-sans text-gray-800">
         <DoctorSidebar activePage="records" />

         <main className="flex-1 flex flex-col h-screen overflow-hidden">
            {/* TOP HEADER — luôn giữ cố định để không remount Sidebar/NotificationBell khi tải hoặc đổi bệnh nhân */}
            <header className="bg-white border-b border-gray-100 shrink-0 z-30 px-8 py-4 flex items-center justify-between sticky top-0">
               <div className="flex items-center gap-4">
                  <button
                     type="button"
                     onClick={() => router.push('/doctor/records')}
                     className="p-2 hover:bg-gray-50 rounded-full transition-colors text-gray-500"
                     title="Quay lại danh sách bệnh án"
                  >
                     <ArrowLeft size={20} />
                  </button>
                  <div>
                     <h1 className="text-xl font-bold text-gray-900 leading-none mb-1.5 flex items-center gap-2">
                        Tạo hồ sơ bệnh án
                        {activeInitData?.patient?.name && (
                           <>
                              <span className="text-gray-300">|</span>
                              <span className="text-[#2563EB]">{activeInitData.patient.name}</span>
                           </>
                        )}
                     </h1>
                     <div className="text-[13px] text-gray-500 flex items-center gap-1.5">
                        <span>
                           {patientId > 0
                              ? 'Vui lòng điền đầy đủ các thông tin khám bệnh bên dưới'
                              : 'Chọn bệnh nhân đang khám hoặc đã check-in để bắt đầu tạo bệnh án'}
                        </span>
                     </div>
                  </div>
               </div>

               <div className="flex items-center gap-3">
                  {patientId > 0 && (
                     <button
                        type="button"
                        onClick={handleChangePatient}
                        className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl transition-colors"
                     >
                        <ArrowRightLeft size={14} /> Đổi bệnh nhân
                     </button>
                  )}
                  <DoctorAccount
                     fullName={doctorHeaderInfo?.name}
                     specialty={doctorHeaderInfo?.specialty}
                  />
               </div>
            </header>

            {/* CHẾ ĐỘ 1: CHỌN BỆNH NHÂN NGAY TRONG TRANG TẠO BỆNH ÁN */}
            {patientId === 0 ? (
               <div className="flex-1 overflow-y-auto px-8 py-8 custom-scrollbar">
                  <div className="max-w-4xl mx-auto space-y-6">
                     <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                        <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                           <div className="flex items-center gap-2">
                              <Users size={18} className="text-[#2563EB]" />
                              <div>
                                 <h2 className="font-bold text-gray-900 text-[15px]">Chọn bệnh nhân để tạo bệnh án</h2>
                                 <p className="text-xs text-gray-500">Hiển thị các lượt khám đang khám hoặc đã check-in hôm nay của bạn chưa có bệnh án.</p>
                              </div>
                           </div>
                           <button
                              type="button"
                              onClick={() => setEligibleReloadTick((tick) => tick + 1)}
                              disabled={isLoadingEligible}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
                           >
                              <RefreshCw size={14} className={isLoadingEligible ? 'animate-spin' : ''} /> Làm mới
                           </button>
                        </div>

                        <div className="p-6 space-y-4">
                           <div className="relative">
                              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                              <input
                                 type="text"
                                 value={candidateSearch}
                                 onChange={(e) => setCandidateSearch(e.target.value)}
                                 placeholder="Tìm theo tên bệnh nhân, mã BN, số điện thoại hoặc mã lịch hẹn..."
                                 className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                              />
                           </div>

                           {eligibleError && (
                              <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm font-medium flex items-center gap-2">
                                 <AlertTriangle size={16} className="shrink-0" />
                                 <span>{eligibleError}</span>
                              </div>
                           )}

                           {isLoadingEligible ? (
                              <div className="py-16 flex flex-col items-center justify-center text-gray-400 gap-3">
                                 <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                                 <p className="text-sm">Đang tải danh sách bệnh nhân chờ khám...</p>
                              </div>
                           ) : filteredCandidates.length > 0 ? (
                              <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                                 {filteredCandidates.map((candidate) => (
                                    <div
                                       key={candidate.appointmentId}
                                       className="p-4 bg-white hover:bg-blue-50/30 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                                    >
                                       <div className="flex items-start gap-3.5 min-w-0">
                                          <PatientAvatar fullName={candidate.patientName} size="sm" />
                                          <div className="min-w-0">
                                             <div className="flex flex-wrap items-center gap-2">
                                                <p className="font-bold text-gray-900 text-sm">{candidate.patientName}</p>
                                                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600 text-[11px] font-bold">
                                                   {candidate.patientCode}
                                                </span>
                                                <span
                                                   className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                                      candidate.status === 'Đang khám'
                                                         ? 'bg-purple-50 text-purple-700 border border-purple-100'
                                                         : 'bg-blue-50 text-blue-700 border border-blue-100'
                                                   }`}
                                                >
                                                   {candidate.status}
                                                </span>
                                             </div>
                                             <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                                                <span className="inline-flex items-center gap-1">
                                                   <Clock size={12} className="text-gray-400" /> {candidate.bookingTime} ({candidate.bookingDate})
                                                </span>
                                                <span>Mã lịch: <strong className="text-gray-700">{candidate.appointmentCode}</strong></span>
                                                <span>SĐT: {candidate.phone}</span>
                                             </div>
                                             <p className="mt-1 text-xs text-gray-600 line-clamp-1">
                                                <span className="font-semibold text-gray-700">Lý do khám:</span> {candidate.reason}
                                             </p>
                                             {!candidate.canSelect && candidate.blockReason && (
                                                <p className="mt-1.5 text-xs text-red-600 font-medium flex items-center gap-1">
                                                   <AlertTriangle size={13} className="shrink-0" />
                                                   <span>{candidate.blockReason}</span>
                                                </p>
                                             )}
                                          </div>
                                       </div>

                                       <div className="shrink-0">
                                          {candidate.canSelect ? (
                                             <button
                                                type="button"
                                                onClick={() => handleSelectCandidate(candidate.patientId, candidate.appointmentId)}
                                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-bold shadow-sm hover:bg-blue-700 transition-colors"
                                             >
                                                <Stethoscope size={14} /> Chọn khám
                                             </button>
                                          ) : (
                                             <button
                                                type="button"
                                                disabled
                                                title={candidate.blockReason || 'Không thể chọn bệnh nhân này lúc này'}
                                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-gray-100 text-gray-400 border border-gray-200 rounded-xl text-xs font-bold cursor-not-allowed"
                                             >
                                                <Stethoscope size={14} /> Đang khám BS khác
                                             </button>
                                          )}
                                       </div>
                                    </div>
                                 ))}
                              </div>
                           ) : (
                              <div className="py-14 px-6 text-center bg-gray-50/60 rounded-xl border border-dashed border-gray-200">
                                 <Users size={40} className="mx-auto text-gray-300 mb-3" />
                                 <h3 className="text-base font-bold text-gray-900 mb-1">
                                    {candidateSearch.trim()
                                       ? 'Không tìm thấy bệnh nhân phù hợp'
                                       : 'Hiện chưa có bệnh nhân nào sẵn sàng tạo bệnh án'}
                                 </h3>
                                 <p className="text-sm text-gray-500 max-w-md mx-auto mb-5">
                                    {candidateSearch.trim()
                                       ? 'Thử tìm kiếm với từ khóa khác hoặc xóa bộ lọc hiện tại.'
                                       : 'Chỉ những bệnh nhân đã check-in hoặc đang khám trong lịch hẹn của bạn hôm nay mới có thể tạo hồ sơ bệnh án.'}
                                 </p>
                                 <div className="flex flex-wrap items-center justify-center gap-3">
                                    <Link
                                       href="/doctor/today-appointments"
                                       className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-colors shadow-sm"
                                    >
                                       <CalendarCheck size={14} /> Xem lịch hẹn hôm nay
                                    </Link>
                                    <Link
                                       href="/doctor/records"
                                       className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-xl text-xs font-bold hover:bg-gray-50 transition-colors"
                                    >
                                       Về danh sách bệnh án
                                    </Link>
                                 </div>
                              </div>
                           )}
                        </div>
                     </div>
                  </div>
               </div>
            ) : isLoadingPatient ? (
               <div className="flex-1 flex flex-col items-center justify-center text-gray-400 gap-3">
                  <div className="w-8 h-8 border-4 border-[#2563EB] border-t-transparent rounded-full animate-spin"></div>
                  <p className="text-sm">Đang tải hồ sơ bệnh nhân...</p>
               </div>
            ) : !activeInitData || activePatientError ? (
               <div className="flex-1 flex items-center justify-center p-8">
                  <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center max-w-md">
                     <div className="w-14 h-14 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
                        <AlertTriangle size={26} />
                     </div>
                     <h2 className="text-lg font-bold text-gray-900 mb-2">Không thể tải thông tin bệnh nhân</h2>
                     <p className="text-sm text-gray-500 mb-6">{activePatientError || 'Vui lòng chọn lại bệnh nhân đang chờ khám của bạn.'}</p>
                     <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                           type="button"
                           onClick={handleChangePatient}
                           className="px-5 py-2.5 bg-[#2563EB] text-white rounded-xl text-sm font-bold shadow-sm hover:bg-blue-700 transition-colors"
                        >
                           Chọn bệnh nhân khác
                        </button>
                        <Link
                           href="/doctor/records"
                           className="px-5 py-2.5 bg-white border border-gray-200 text-gray-700 rounded-xl text-sm font-bold hover:bg-gray-50 transition-colors"
                        >
                           Về danh sách bệnh án
                        </Link>
                     </div>
                  </div>
               </div>
            ) : (
               <>
                  {/* SCROLLABLE BODY */}
                  <div className="flex-1 overflow-y-auto px-8 py-8 pb-28 custom-scrollbar">
                     <div className="max-w-4xl mx-auto space-y-6">

                        {!canCreateRecord && (
                           <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="flex items-start gap-3">
                                 <AlertTriangle size={20} className="shrink-0 mt-0.5 text-red-600" />
                                 <div>
                                    <p className="font-bold text-sm">Không thể tạo hồ sơ bệnh án cho bệnh nhân này lúc này</p>
                                    <p className="text-sm mt-1">{activeInitData.blockReason || 'Bệnh nhân hiện không có lượt khám hợp lệ (đã check-in / đang khám) với bạn.'}</p>
                                 </div>
                              </div>
                              <button
                                 type="button"
                                 onClick={handleChangePatient}
                                 className="shrink-0 px-4 py-2 bg-white border border-red-200 text-red-700 rounded-xl text-xs font-bold hover:bg-red-100/60 transition-colors"
                              >
                                 Chọn bệnh nhân khác
                              </button>
                           </div>
                        )}

                        {/* 1. THÔNG TIN KHÁM BỆNH */}
                        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                           <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                 <User size={18} className="text-[#2563EB]" />
                                 <h2 className="font-bold text-gray-900 text-[15px]">1. Thông tin hành chính & Lần khám</h2>
                              </div>
                              {activeInitData.appointment && (
                                 <div className="flex items-center gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-[#2563EB] font-bold">
                                       <CalendarCheck size={13} />
                                       {activeInitData.appointment.appointmentCode || `LH-${activeInitData.appointment.id}`}
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gray-100 text-gray-700 font-semibold">
                                       <Clock size={13} /> {activeInitData.appointment.bookingTime} · {activeInitData.appointment.bookingDate}
                                    </span>
                                 </div>
                              )}
                           </div>
                           <div className="p-6">
                              <div className="flex items-center gap-6 mb-6 pb-6 border-b border-gray-50">
                                 <PatientAvatar fullName={activeInitData.patient.name} size="sm" className="h-16 w-16 text-xl" />
                                 <div className="flex-1 grid grid-cols-3 gap-4 text-[13px]">
                                    <div>
                                       <p className="text-gray-500 mb-1">Mã bệnh nhân</p>
                                       <p className="font-bold text-gray-900">{activeInitData.patient.code}</p>
                                    </div>
                                    <div>
                                       <p className="text-gray-500 mb-1">Ngày sinh</p>
                                       <p className="font-bold text-gray-900">{activeInitData.patient.dob?.includes('-') ? activeInitData.patient.dob.split('-').reverse().join('/') : activeInitData.patient.dob}</p>
                                    </div>
                                    <div>
                                       <p className="text-gray-500 mb-1">Giới tính</p>
                                       <p className="font-bold text-gray-900">{activeInitData.patient.gender}</p>
                                    </div>
                                 </div>
                              </div>

                              <div className="space-y-4">
                                 <div>
                                    <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Lý do khám <span className="text-red-500">*</span></label>
                                    <input type="text" value={reason} onChange={e => setReason(e.target.value)} placeholder="Nhập lý do bệnh nhân đến khám" className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
                                 </div>
                                 <div className="grid grid-cols-2 gap-4">
                                    <div>
                                       <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Triệu chứng (Bệnh sử) <span className="text-red-500">*</span></label>
                                       <textarea rows={3} value={symptoms} onChange={e => setSymptoms(e.target.value)} placeholder="Mô tả các triệu chứng lâm sàng" className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"></textarea>
                                    </div>
                                    <div>
                                       <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Tiền sử bệnh</label>
                                       <textarea rows={3} value={medicalHistory} onChange={e => setMedicalHistory(e.target.value)} placeholder="Tiền sử bệnh lý cá nhân và gia đình" className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"></textarea>
                                    </div>
                                 </div>
                              </div>
                           </div>
                        </div>

                        {/* 2. SINH HIỆU */}
                        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                           <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex items-center gap-2">
                              <Activity size={18} className="text-red-500" />
                              <h2 className="font-bold text-gray-900 text-[15px]">2. Chỉ số sinh tồn</h2>
                              <span className="ml-auto hidden sm:inline text-[11px] font-medium text-gray-400">
                                 Nhóm máu đồng bộ trực tiếp với hồ sơ bệnh nhân
                              </span>
                           </div>
                           <div className="p-6 pb-8">
                              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-x-3 gap-y-7">
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Huyết áp</label>
                                    <div className="relative">
                                       <input type="text" value={bloodPressure} onChange={e => setBloodPressure(e.target.value)} placeholder="120/80" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">mmHg</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Nhịp tim</label>
                                    <div className="relative">
                                       <input type="text" value={heartRate} onChange={e => setHeartRate(e.target.value)} placeholder="70" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">lần/p</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Nhiệt độ</label>
                                    <div className="relative">
                                       <input type="text" value={temperature} onChange={e => setTemperature(e.target.value)} placeholder="37" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">°C</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">SpO2</label>
                                    <div className="relative">
                                       <input type="text" value={spO2} onChange={e => setSpO2(e.target.value)} placeholder="98" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">%</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Cân nặng</label>
                                    <div className="relative">
                                       <input type="text" value={weight} onChange={e => setWeight(e.target.value)} placeholder="65" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">kg</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Chiều cao</label>
                                    <div className="relative">
                                       <input type="text" value={height} onChange={e => setHeight(e.target.value)} placeholder="170" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 font-medium" />
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">cm</span>
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[12px] font-bold text-gray-600 mb-1.5">Nhóm máu</label>
                                    <div className="relative">
                                       <select
                                          value={bloodType}
                                          onChange={e => setBloodType(e.target.value)}
                                          aria-label="Nhóm máu"
                                          className={`w-full px-2 py-2 bg-white border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:border-blue-500 cursor-pointer ${bloodType ? 'font-bold text-red-600' : 'font-medium text-gray-400'}`}
                                       >
                                          <option value="" className="text-gray-500 font-normal">Chưa rõ</option>
                                          {(bloodType && !BLOOD_TYPE_OPTIONS.includes(bloodType as (typeof BLOOD_TYPE_OPTIONS)[number])
                                             ? [bloodType, ...BLOOD_TYPE_OPTIONS]
                                             : [...BLOOD_TYPE_OPTIONS]
                                          ).map(option => (
                                             <option key={option} value={option} className="text-gray-900 font-medium">
                                                {option}
                                             </option>
                                          ))}
                                       </select>
                                       <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] text-gray-400 whitespace-nowrap">
                                          {getRhFactorShortLabel(bloodType)}
                                       </span>
                                    </div>
                                 </div>
                              </div>
                           </div>
                        </div>

                        {/* 3. KHÁM LÂM SÀNG & CHẨN ĐOÁN */}
                        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                           <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex items-center gap-2">
                              <Stethoscope size={18} className="text-emerald-500" />
                              <h2 className="font-bold text-gray-900 text-[15px]">3. Khám lâm sàng & Chẩn đoán</h2>
                           </div>
                           <div className="p-6 space-y-5">
                              <div>
                                 <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Khám lâm sàng toàn thân & các cơ quan</label>
                                 <textarea rows={3} value={clinicalExam} onChange={e => setClinicalExam(e.target.value)} placeholder="Ghi nhận các dấu hiệu lâm sàng khi thăm khám..." className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"></textarea>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                 <div>
                                    <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Chẩn đoán sơ bộ / chính <span className="text-red-500">*</span></label>
                                    <div className="relative">
                                       <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                                       <input type="text" value={diagnosis} onChange={e => setDiagnosis(e.target.value)} placeholder="Tìm chẩn đoán (ICD-10)..." className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
                                    </div>
                                 </div>
                                 <div>
                                    <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Chẩn đoán phụ (kèm theo)</label>
                                    <div className="relative">
                                       <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                                       <input type="text" value={secondaryDiagnosis} onChange={e => setSecondaryDiagnosis(e.target.value)} placeholder="Tìm chẩn đoán (ICD-10)..." className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500" />
                                    </div>
                                 </div>
                              </div>
                           </div>
                        </div>

                        {/* 4. ĐIỀU TRỊ & KẾ HOẠCH */}
                        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                           <div className="px-6 py-4 border-b border-gray-100 bg-gray-50/50 flex items-center gap-2">
                              <FileText size={18} className="text-orange-500" />
                              <h2 className="font-bold text-gray-900 text-[15px]">4. Hướng điều trị & Kế hoạch theo dõi</h2>
                           </div>
                           <div className="p-6 space-y-5">
                              <div>
                                 <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Hướng điều trị / Phác đồ</label>
                                 <textarea rows={3} value={treatment} onChange={e => setTreatment(e.target.value)} placeholder="Ghi nhận phương pháp điều trị, các chỉ định cần thiết..." className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none"></textarea>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-orange-50/50 p-4 rounded-xl border border-orange-100/50">
                                 <div>
                                    <label className="block text-[13px] font-bold text-gray-700 mb-1.5 flex items-center gap-1.5"><CalendarClock size={16} className="text-orange-500" /> Kế hoạch tái khám</label>
                                    <div className="grid grid-cols-2 gap-3 mb-3">
                                       <div className="relative w-full h-full">
                                          <div className={`absolute inset-0 px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm flex items-center justify-between pointer-events-none ${followUpDate ? 'text-gray-900' : 'text-gray-400'}`}>
                                             <span>{followUpDate ? followUpDate.split('-').reverse().join('/') : 'dd/mm/yyyy'}</span>
                                             <CalendarClock size={16} className="text-gray-400" />
                                          </div>
                                          <input
                                             type="date"
                                             value={followUpDate}
                                             onChange={e => setFollowUpDate(e.target.value)}
                                             className="date-picker-overlay absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                          />
                                       </div>
                                       <input type="time" value={followUpTime} onChange={e => setFollowUpTime(e.target.value)} className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-orange-500" />
                                    </div>
                                    <input type="text" value={followUpReason} onChange={e => setFollowUpReason(e.target.value)} placeholder="Lý do tái khám (nếu có)" className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-orange-500" />
                                 </div>
                                 <div>
                                    <label className="block text-[13px] font-bold text-gray-700 mb-1.5">Ghi chú thêm</label>
                                    <textarea rows={4} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Những dặn dò thêm cho bệnh nhân hoặc lưu ý chuyên môn..." className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-orange-500 resize-none"></textarea>
                                 </div>
                              </div>
                           </div>
                        </div>

                     </div>
                  </div>

                  {/* BOTTOM FIXED ACTION BAR */}
                  <div className="bg-white border-t border-gray-100 px-8 py-4 shrink-0 flex items-center justify-between z-20">
                     <button
                        type="button"
                        onClick={() => router.push('/doctor/records')}
                        className="flex items-center gap-2 px-5 py-2.5 text-[13px] font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors"
                     >
                        <X size={16} /> Hủy bỏ
                     </button>

                     <div className="flex items-center gap-3">
                        <button
                           type="button"
                           onClick={() => handleSave(false)}
                           disabled={isSubmitting || !canCreateRecord || !reason || !diagnosis || !symptoms}
                           className="flex items-center gap-1.5 px-5 py-2.5 bg-white border border-[#2563EB] rounded-xl text-[13px] font-bold text-[#2563EB] hover:bg-blue-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                           title="Lưu bệnh án nhưng giữ lượt khám đang mở để tiếp tục chỉ định xét nghiệm / kê đơn thuốc"
                        >
                           <Save size={16} /> Lưu & Tiếp tục khám
                        </button>
                        <button
                           type="button"
                           onClick={() => handleSave(true)}
                           disabled={isSubmitting || !canCreateRecord || !reason || !diagnosis || !symptoms}
                           className="flex items-center gap-1.5 px-8 py-2.5 bg-[#2563EB] text-white rounded-xl shadow-md text-[13px] font-bold hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                           {isSubmitting ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Save size={16} />}
                           {isSubmitting ? 'Đang lưu...' : 'Lưu và Hoàn thành'}
                        </button>
                     </div>
                  </div>
               </>
            )}

         </main>
      </div>
   );
}

export default function DoctorMedicalRecordCreate() {
   return (
      <Suspense fallback={<DoctorMedicalRecordCreateShellFallback />}>
         <DoctorMedicalRecordCreateContent />
      </Suspense>
   );
}
