'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, Users, Check, ArrowLeft, ArrowRight, Info, HeartPulse, Activity, Stethoscope, X, Phone, User, Loader2, Eye, Calendar, Smile, Bone, CheckCircle2, Landmark, ChevronDown } from 'lucide-react';
import QRCode from 'react-qr-code';
import PatientSidebar from '@/app/patient/Sidebar';
import NotificationBell from '@/components/NotificationBell';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';
import { toast } from 'react-hot-toast';

import { getPatientAppointmentData, getBookedTimes, getAvailableSchedules, createAppointments, searchAndLinkPatient, verifyPatientForFamily } from '@/app/patient/appointments/actions';
import { generateRequestId } from '@/lib/booking-utils';
import Step1Patient from './components/Step1Patient';
import Step2BookingMethod from './components/Step2BookingMethod';
import Step3DateTime from './components/Step3DateTime';
import Step4Confirm from './components/Step4Confirm';
import PatientAccount from '@/components/PatientAccount';
export default function PatientAppointmentsPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const bookingInFlight = useRef(false);

  const [userData, setUserData] = useState<any>(null);
  const [doctorsList, setDoctorsList] = useState<any[]>([]);
  const [bookedTimes, setBookedTimes] = useState<string[]>([]);
  const [doctorSchedules, setDoctorSchedules] = useState<any[]>([]);
  const [patientActiveBookings, setPatientActiveBookings] = useState<any[]>([]);

  const [facilities, setFacilities] = useState<any[]>([]);
  const [specialties, setSpecialties] = useState<any[]>([]);
  const [clinics, setClinics] = useState<any[]>([]);

  const [bookingData, setBookingData] = useState({
    facility: '',
    clinicName: '',
    roomNumber: '',
    specialty: '',
    doctor: '',
    doctorId: 0,
    doctorPrice: 150000,
    date: '',
    finalCodes: [] as string[]
  });

  const [patients, setPatients] = useState<any[]>([
    { id: 1, name: '', phone: '', address: '', time: '', reason: '', facility: '', specialty: '', doctor: '', doctorId: 0, doctorPrice: 0, cccd: '', patientCode: '' }
  ]);
  const [activePatientId, setActivePatientId] = useState<number>(1);
  const [bookingMethod, setBookingMethod] = useState<'specialty' | 'doctor' | 'clinic' | null>(null);
  const [activeModal, setActiveModal] = useState<'facility' | 'specialty' | 'doctor' | 'clinic' | null>(null);
  const [clinicSearchQuery, setClinicSearchQuery] = useState('');
  const [specialtySearchQuery, setSpecialtySearchQuery] = useState('');
  const [doctorSearchQuery, setDoctorSearchQuery] = useState('');

  const [isAddPatientModalOpen, setIsAddPatientModalOpen] = useState(false);
  const [addPatientModalStep, setAddPatientModalStep] = useState(1);
  const [isLinkingPatient, setIsLinkingPatient] = useState(false);
  const [newPatientForm, setNewPatientForm] = useState({ name: '', dob: '', cccd: '', phone: '', relationship: '' });


  const handleVerifyPatient = async () => {
    if (!newPatientForm.name || !newPatientForm.dob || !newPatientForm.cccd) {
      toast.error('Vui lòng điền đầy đủ Họ tên, Ngày sinh và CCCD!');
      return;
    }

    setIsLinkingPatient(true);
    const res = await verifyPatientForFamily(newPatientForm.cccd, newPatientForm.dob, newPatientForm.name);
    setIsLinkingPatient(false);

    if (res.success && res.patient) {
      setNewPatientForm({ ...newPatientForm, phone: res.patient.phone || '' });
      setAddPatientModalStep(2); // Go to step 2
    } else {
      toast.error(res.message || 'Không tìm thấy hồ sơ phù hợp');
    }
  };

  const handleAddNewPatient = async () => {
    if (!newPatientForm.relationship) {
      toast.error('Vui lòng chọn mối quan hệ!');
      return;
    }

    setIsLinkingPatient(true);
    const res = await searchAndLinkPatient(newPatientForm.cccd, newPatientForm.dob, newPatientForm.relationship);
    setIsLinkingPatient(false);

    if (res.success && res.patient) {
      // Gửi sự kiện cập nhật để chuông thông báo hiển thị ngay thông báo liên kết người thân
      notifyNotificationsUpdated();
      toast.success('Đã liên kết hồ sơ thành công!');
      const newP = {
        id: res.patient.id,
        name: res.patient.name,
        phone: res.patient.phone,
        dob: res.patient.dob,
        address: res.patient.address,
        time: '',
        reason: '',
        cccd: res.patient.cccd,
        patientCode: res.patient.patientCode,
        specialty: bookingData.specialty,
        doctor: bookingData.doctor,
        doctorId: bookingData.doctorId,
        doctorPrice: bookingData.doctorPrice,
        relationship: res.patient.relationship
      };

      setPatients([...patients, newP]);
      setActivePatientId(newP.id);
      setIsAddPatientModalOpen(false);
      setAddPatientModalStep(1);
      setNewPatientForm({ name: '', dob: '', cccd: '', phone: '', relationship: '' });
    } else {
      toast.error(res.message || 'Lỗi khi liên kết hồ sơ');
    }
  };


  useEffect(() => {
    const fetchData = async () => {
      const res = await getPatientAppointmentData();
      if (res.success && res.data) {
        // KIỂM TRA HỒ SƠ ĐẦY ĐỦ CHƯA TRƯỚC KHI CHO ĐẶT LỊCH
        const u = res.data.user;
        if (!u) {
          router.push('/login');
          return;
        }

        const isProfileComplete = u.fullName && u.phone && u.dob && u.gender && u.address && u.patientProfile?.cccd;
        
        if (!isProfileComplete) {
          router.push('/patient/complete-profile');
          return;
        }

        setUserData(u);

        // Cập nhật người đầu tiên và nạp danh sách người thân từ DB
        if (patients[0].name === '' && res.data.user) {
          const mainUser = {
            id: res.data.user.id,
            name: res.data.user?.fullName || '',
            phone: res.data.user?.phone || '',
            dob: res.data.user?.dob || '',
            address: res.data.user?.address || '',
            time: '',
            reason: '',
            specialty: '',
            doctor: '',
            doctorId: 0,
            doctorPrice: 0,
            cccd: res.data.user?.patientProfile?.cccd || '',
            patientCode: res.data.user?.patientProfile?.patientCode || '',
            relationship: 'Chủ tài khoản'
          };

          const familyMembers = (res.data.user.managedFamilyMembers || []).map((fm: any) => ({
            id: fm.patient.id,
            name: fm.patient.fullName || '',
            phone: fm.patient.phone || '',
            dob: fm.patient.dob || '',
            address: fm.patient.address || '',
            time: '',
            reason: '',
            specialty: '',
            doctor: '',
            doctorId: 0,
            doctorPrice: 0,
            cccd: fm.patient.patientProfile?.cccd || '',
            patientCode: fm.patient.patientProfile?.patientCode || '',
            relationship: fm.relationship || 'Thành viên gia đình'
          }));

          setPatients([mainUser, ...familyMembers]);
          setActivePatientId(mainUser.id);
        }

        const formattedDoctors = res.data.doctors.map((doc: any) => ({
          id: doc.id,
          name: doc.fullName,
          address: doc.address || '',
          specialty: doc.doctorProfile?.specialty?.name || (doc.fullName.includes('Bình') ? 'Nội tổng quát' : 'Đa khoa'),
          exp: doc.doctorProfile?.experience || '5 năm',
          rating: doc.doctorProfile?.rating || 5.0,
          price: (doc.doctorProfile?.price || 150000).toLocaleString('vi-VN') + 'đ',
          rawPrice: doc.doctorProfile?.price || 150000,
          image: doc.doctorProfile?.imagePrefix || 'BS',
          avatar: doc.avatar || null,
          degree: doc.doctorProfile?.degree || 'Thạc sĩ Y Khoa',
          university: doc.doctorProfile?.university || 'Đại học Y Dược',
          languages: doc.doctorProfile?.languages || 'Tiếng Việt, Tiếng Anh',
          certificates: doc.doctorProfile?.certificateNumber || 'Chứng chỉ Hành nghề, CME',
          bio: doc.doctorProfile?.bio || '',
          status: doc.doctorProfile?.status || 'Đang làm việc',
          clinics: doc.doctorProfile?.clinics || []
        }));
        setDoctorsList(formattedDoctors);

        setFacilities(res.data.facilities || []);

        const iconMap: any = { Stethoscope, HeartPulse, Smile, Bone, Eye, Activity };
        setSpecialties((res.data.specialties || []).map((s: any) => ({
          ...s,
          icon: iconMap[s.iconType] || Stethoscope
        })));

        setClinics(res.data.clinics || []);
      } else {
        router.push('/login');
      }
      setIsLoading(false);
    };
    fetchData();
  }, [router]);

  useEffect(() => {
    let active = true;
    const fetchSchedules = async () => {
      if (bookingData.doctorId || bookingData.specialty || bookingData.facility) {
        const res = await getAvailableSchedules(bookingData);
        if (active) {
          setDoctorSchedules(res.success ? res.schedules : []);
          setPatientActiveBookings(res.success ? (res.patientActiveBookings || []) : []);
        }
      } else {
        setDoctorSchedules([]);
      }
    };
    fetchSchedules();
    return () => { active = false; };
  }, [bookingData.doctorId, bookingData.specialty, bookingData.facility, bookingData.clinicName]);

  useEffect(() => {
    const fetchTimes = async () => {
      if (bookingData.doctorId && bookingData.date) {
        const fullDate = bookingData.date.split('-').reverse().join('/');
        const res = await getBookedTimes(bookingData.doctorId, fullDate);
        if (res.success) setBookedTimes(res.bookedTimes);
      }
    };
    fetchTimes();
  }, [bookingData.doctorId, bookingData.date]);

  const handleConfirmBooking = async () => {
    if (bookingInFlight.current) return;
    bookingInFlight.current = true;
    setIsSubmitting(true);
    const fullDate = bookingData.date.split('-').reverse().join('/');

    const bookingPatients = patients.filter(p => p.time).map(patient => ({ ...patient, requestId: patient.requestId || generateRequestId() }));
    setPatients(prev => prev.map(patient => bookingPatients.find(p => p.id === patient.id) || patient));
    try {
      const res = await createAppointments(bookingPatients.map(patient => ({
        patientId: patient.id,
        doctorId: patient.doctorId,
        scheduleId: patient.scheduleId,
        requestId: patient.requestId,
        specialty: patient.specialty,
        date: fullDate,
        time: patient.time,
        reason: patient.reason || 'Đặt lịch khám trực tuyến',
      })));
      if (res.success && res.appointments) {
        setBookingData(prev => ({ ...prev, finalCodes: res.appointments.map(appointment => appointment.appointmentCode) }));
        // Gửi sự kiện cập nhật để chuông thông báo hiển thị ngay thông báo đặt lịch mới
        notifyNotificationsUpdated();
        setStep(5);
      } else {
        toast.error(res.message || 'Không thể đặt lịch. Vui lòng chọn lại giờ khám.');
        const schedules = await getAvailableSchedules(bookingData);
        setDoctorSchedules(schedules.success ? schedules.schedules : []);
        setPatientActiveBookings(schedules.success ? (schedules.patientActiveBookings || []) : []);
        setStep(3);
      }
    } catch {
      toast.error('Không thể kết nối máy chủ. Vui lòng thử lại yêu cầu này.');
    } finally {
      setIsSubmitting(false);
      bookingInFlight.current = false;
    }
  };

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]"><Loader2 className="w-10 h-10 text-[#2563EB] animate-spin" /></div>;
  }

  const bookingDateParts = bookingData.date.split('-');
  const formattedBookingDate = bookingDateParts.length === 3
    ? `${bookingDateParts[2]}/${bookingDateParts[1]}/${bookingDateParts[0]}`
    : bookingData.date;

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800 overflow-hidden">

      {/* ==========================================
          1. SIDEBAR
      ========================================== */}
      <PatientSidebar activePage="appointments" />

      {/* ==========================================
          2. MAIN CONTENT AREA
      ========================================== */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">

        {/* TOP HEADER */}
        <header className="h-20 bg-white/80 backdrop-blur-md border-b border-gray-200 flex items-center justify-between px-8 shrink-0 z-30">
          <div className="flex items-center gap-4">
            <div className="bg-blue-50 p-2 rounded-lg"><CalendarDays className="text-[#2563EB]" size={24} /></div>
            <div>
              <h1 className="text-xl font-bold text-gray-900">Quản lý Lịch khám</h1>
            </div>
          </div>
          <div className="flex items-center gap-6 ml-auto">
            <NotificationBell />
            <PatientAccount fullName={userData?.fullName} />
          </div>
        </header>

        {/* SCROLLABLE CONTENT */}
        <div className="flex-1 overflow-y-auto p-4 md:p-8 animate-in fade-in duration-500">

          {/* =======================================
              TAB 1: WIZARD ĐẶT LỊCH
          ======================================= */}
          <div className={`mx-auto transition-all duration-500 ${step === 5 ? 'max-w-7xl' : 'max-w-4xl'}`}>

            {/* STEPPER */}
            <div className="max-w-4xl mx-auto flex justify-between items-center mb-8 px-4 sm:px-12 relative">
              <div className="absolute left-10 right-10 top-1/2 -translate-y-1/2 h-1 bg-gray-200 rounded-full z-0 overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(step - 1, 3) * 33.3333}%` }}
                ></div>
              </div>

              {[
                { id: 1, label: 'Thành viên' },
                { id: 2, label: 'Phương thức' },
                { id: 3, label: 'Lịch khám' },
                { id: 4, label: 'Xác nhận' }
              ].map((s) => (
                <div key={s.id} className="relative z-10 flex flex-col items-center gap-2">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm transition-all shadow-sm ${step >= s.id ? 'bg-[#2563EB] text-white ring-4 ring-blue-50' : 'bg-white text-gray-400 border-2 border-gray-200'}`}>
                    {step > s.id ? <Check size={18} strokeWidth={3} /> : s.id}
                  </div>
                  <span className={`text-xs font-bold ${step >= s.id ? 'text-[#2563EB]' : 'text-gray-400'}`}>{s.label}</span>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden min-h-[500px] flex flex-col relative animate-in fade-in slide-in-from-bottom-4">

              {/* STEP 1: THÀNH VIÊN */}
              {step === 1 && (
                <Step1Patient
                  patients={patients}
                  setPatients={setPatients}
                  activePatientId={activePatientId}
                  setActivePatientId={setActivePatientId}
                  userData={userData}
                  setIsAddPatientModalOpen={setIsAddPatientModalOpen}
                  setStep={setStep}
                />
              )}

              {/* STEP 2: PHƯƠNG THỨC */}
              {step === 2 && (
                <Step2BookingMethod
                  setStep={setStep}
                  patients={patients}
                  setPatients={setPatients}
                  activePatientId={activePatientId}
                  bookingData={bookingData}
                  setBookingData={setBookingData}
                  activeModal={activeModal}
                  setActiveModal={setActiveModal}
                  bookingMethod={bookingMethod}
                  setBookingMethod={setBookingMethod}
                  facilities={facilities}
                  specialties={specialties}
                  doctorsList={doctorsList}
                  clinics={clinics}
                  clinicSearchQuery={clinicSearchQuery}
                  setClinicSearchQuery={setClinicSearchQuery}
                  specialtySearchQuery={specialtySearchQuery}
                  setSpecialtySearchQuery={setSpecialtySearchQuery}
                  doctorSearchQuery={doctorSearchQuery}
                  setDoctorSearchQuery={setDoctorSearchQuery}
                  onNextStep={() => {
                    setPatients(patients.map(p => p.id === activePatientId ? {
                      ...p,
                      facility: bookingData.facility,
                      specialty: bookingData.specialty,
                      doctor: bookingData.doctor,
                      doctorId: bookingData.doctorId,
                      doctorPrice: bookingData.doctorPrice
                    } : p));
                    setStep(3);
                  }}
                />
              )}
              {/* STEP 3: LỊCH KHÁM */}
              {step === 3 && (
                <Step3DateTime
                  setStep={setStep}
                  patients={patients}
                  setPatients={setPatients}
                  activePatientId={activePatientId}
                  bookingData={bookingData}
                  setBookingData={setBookingData}
                  bookingMethod={bookingMethod}
                  bookedTimes={bookedTimes}
                  doctorSchedules={doctorSchedules}
                  patientActiveBookings={patientActiveBookings}
                />
              )}
              {/* STEP 4: XÁC NHẬN */}
              {step === 4 && (
                <Step4Confirm
                  setStep={setStep}
                  patients={patients}
                  setPatients={setPatients}
                  activePatientId={activePatientId}
                  bookingData={bookingData}
                  bookingMethod={bookingMethod}
                  isSubmitting={isSubmitting}
                  onConfirmBooking={handleConfirmBooking}
                />
              )}

              {/* STEP 5: THÀNH CÔNG */}
              {step === 5 && (
                <div className="p-8 flex-1 flex flex-col items-center justify-center text-center animate-in zoom-in-95 duration-500">
                  <div className="w-24 h-24 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center mb-6">
                    <Check size={48} strokeWidth={3} />
                  </div>
                  <h2 className="text-3xl font-black text-gray-900 mb-2">Đặt lịch thành công!</h2>
                  <p className="text-gray-600 max-w-md">Bạn đã đặt thành công <strong className="text-gray-900">{patients.filter(p => p.time).length} lịch khám</strong> vào ngày <strong className="text-[#2563EB]">{formattedBookingDate}</strong>.</p>

                  <div className={`mt-8 w-full flex gap-6 overflow-x-auto p-6 custom-scrollbar items-start ${patients.filter(p => p.time).length > 3 ? 'justify-start' : 'justify-center'}`}>
                    {patients.filter(p => p.time).map((p, idx) => {
                      const code = bookingData.finalCodes[idx] || `LK${Date.now()}`;
                      return (
                        <div key={idx} className="shrink-0 w-[320px] bg-white shadow-2xl relative text-left rounded-3xl overflow-hidden ring-1 ring-gray-200/50">
                          {/* Header */}
                          <div className="text-center p-5 pt-6 border-b-2 border-dashed border-gray-300">
                            <p className="text-xs font-bold uppercase text-gray-500">Hệ thống Y tế</p>
                            <p className="text-sm font-bold uppercase text-gray-800">Phòng Khám Đa Khoa N1</p>
                            <p className="text-[15px] font-bold text-[#2563EB] mt-2 bg-blue-50/80 px-3 py-1 rounded-full inline-block border border-blue-100">Mã lịch: {code}</p>
                            <div className="flex justify-center my-4">
                              <div className="p-2 bg-white border border-gray-200 rounded-xl shadow-sm">
                                <QRCode value={code} size={100} level="M" />
                              </div>
                            </div>
                            <h3 className="text-xl font-bold uppercase mt-1 tracking-wider text-gray-900">Phiếu Khám Bệnh</h3>
                          </div>

                          {/* Body */}
                          <div className="p-5 space-y-2.5 text-sm text-gray-800 border-b-2 border-dashed border-gray-300">
                            <div className="flex justify-between"><span className="text-gray-500">Họ và tên:</span> <span className="font-bold text-right uppercase">{p.name}</span></div>
                            <div className="flex justify-between"><span className="text-gray-500">SĐT:</span> <span className="font-bold text-right">{p.phone}</span></div>
                            <div className="flex justify-between"><span className="text-gray-500">CCCD:</span> <span className="font-bold text-right">{p.cccd || 'Không có'}</span></div>
                            <div className="flex justify-between items-start gap-4"><span className="text-gray-500 shrink-0">Địa chỉ:</span> <span className="font-bold text-right break-words leading-snug">{p.address || 'Không có'}</span></div>
                            <div className="h-px bg-gray-100 my-1"></div>
                            <div className="flex justify-between"><span className="text-gray-500">YC khám:</span> <span className="font-bold text-right">{p.specialty}</span></div>
                            <div className="flex justify-between"><span className="text-gray-500">Bác sĩ:</span> <span className="font-bold text-right">{p.doctor}</span></div>
                            <div className="flex justify-between"><span className="text-gray-500">Giá khám:</span> <span className="font-black text-[#2563EB] text-right">{p.doctorPrice.toLocaleString('vi-VN')} đ</span></div>
                          </div>

                          {/* Footer */}
                          <div className="p-5 text-center bg-gray-50">
                            <p className="text-gray-500 text-xs font-bold uppercase tracking-wider">Giờ khám dự kiến</p>
                            <p className="text-5xl font-black text-gray-900 my-2">{p.time?.split(' - ')[0]}</p>
                            <p className="text-sm font-medium text-gray-600">Ngày {formattedBookingDate}</p>
                          </div>

                        </div>
                      );
                    })}
                  </div>

                  <p className="text-sm font-bold text-orange-500 mt-6 max-w-md bg-orange-50 p-3 rounded-lg flex items-center justify-center gap-2">
                    <Info size={18} /> Vui lòng đưa mã QR này cho lễ tân khi đến khám.
                  </p>

                  <div className="mt-8 flex gap-4 w-full max-w-sm">
                    <button
                      onClick={() => { window.location.reload(); }}
                      className="flex-1 bg-white border-2 border-gray-200 text-gray-700 py-3 rounded-xl font-bold hover:border-gray-300 hover:bg-gray-50 transition"
                    >
                      Đặt lịch mới
                    </button>
                    <button
                      onClick={() => router.push('/patient/dashboard')}
                      className="flex-1 bg-[#2563EB] text-white py-3 rounded-xl font-bold hover:bg-blue-700 shadow-md transition"
                    >
                      Về trang chủ
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

        </div>
      </main>



      {/* ADD PATIENT MODAL */}
      {isAddPatientModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setIsAddPatientModalOpen(false)}
          ></div>
          <div className="relative bg-white shadow-xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200" style={{ borderRadius: '24px' }}>
            <div className="bg-[#2563EB] text-white p-4 flex items-center gap-3">
              <button
                onClick={() => {
                  if (addPatientModalStep === 2) setAddPatientModalStep(1);
                  else setIsAddPatientModalOpen(false);
                }}
                className="p-1 hover:bg-blue-700 rounded-full transition"
              >
                <ArrowLeft size={24} />
              </button>
              <h2 className="text-lg font-bold uppercase tracking-wide">Thêm thành viên</h2>
            </div>

            <div className="p-6 bg-gray-50/50">
              <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-4 flex gap-3 mb-6">
                <Info size={20} className="text-[#2563EB] shrink-0 mt-0.5" />
                <p className="text-sm font-medium text-blue-900">Vui lòng nhập thông tin cơ bản của thành viên gia đình</p>
              </div>

              {addPatientModalStep === 1 && (
                <div className="animate-in slide-in-from-right-4">
                  <div className="space-y-4 mb-8">
                    <div className="relative border border-gray-300 rounded-2xl p-1 pt-2 bg-white focus-within:border-[#2563EB] transition-colors">
                      <label className="absolute -top-2.5 left-3 bg-white px-1 text-xs font-semibold text-gray-500">Họ và tên *</label>
                      <div className="flex items-center">
                        <div className="pl-3 text-gray-400"><User size={20} /></div>
                        <input
                          type="text"
                          placeholder="Nhập họ và tên"
                          value={newPatientForm.name}
                          onChange={(e) => {
                            setNewPatientForm({ ...newPatientForm, name: e.target.value.toUpperCase() });
                          }}
                          className="w-full px-3 py-2.5 bg-transparent text-base outline-none font-medium text-gray-900"
                        />
                      </div>
                    </div>

                    <div className="relative border border-gray-300 rounded-2xl p-1 pt-2 bg-white focus-within:border-[#2563EB] transition-colors">
                      <label className="absolute -top-2.5 left-3 bg-white px-1 text-xs font-semibold text-gray-500">Ngày sinh (Ngày/Tháng/Năm) *</label>
                      <div className="flex items-center">
                        <div className="pl-3 text-gray-400"><Calendar size={20} /></div>
                        <input
                          type="text"
                          placeholder="VD: 01/01/1990"
                          value={newPatientForm.dob}
                          maxLength={10}
                          onChange={(e) => setNewPatientForm({ ...newPatientForm, dob: e.target.value })}
                          className="w-full px-3 py-2.5 bg-transparent text-base outline-none font-medium text-gray-900"
                        />
                      </div>
                      <p className="absolute bottom-1 right-2 text-right text-[10px] text-gray-400 px-2">{newPatientForm.dob.length}/10</p>
                    </div>

                    <div className="relative border border-gray-300 rounded-2xl p-1 pt-2 bg-white focus-within:border-[#2563EB] transition-colors">
                      <label className="absolute -top-2.5 left-3 bg-white px-1 text-xs font-semibold text-gray-500">Số CCCD / Mã định danh *</label>
                      <div className="flex items-center">
                        <div className="pl-3 text-gray-400"><Landmark size={20} /></div>
                        <input
                          type="text"
                          placeholder="Nhập CCCD"
                          value={newPatientForm.cccd}
                          maxLength={20}
                          onChange={(e) => setNewPatientForm({ ...newPatientForm, cccd: e.target.value })}
                          className="w-full px-3 py-2.5 bg-transparent text-base outline-none font-medium text-gray-900"
                        />
                      </div>
                      <p className="absolute bottom-1 right-2 text-right text-[10px] text-gray-400 px-2">{newPatientForm.cccd.length}/20</p>
                    </div>


                  </div>

                  <div className="space-y-4">
                    <button
                      disabled={!newPatientForm.name || !newPatientForm.dob || !newPatientForm.cccd || isLinkingPatient}
                      onClick={handleVerifyPatient}
                      className="w-full py-4 bg-[#2563EB] hover:bg-blue-700 text-white font-bold rounded-2xl transition shadow-md flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isLinkingPatient ? <Loader2 size={20} className="animate-spin" /> : <ArrowRight size={20} />}
                      {isLinkingPatient ? 'Đang kiểm tra...' : 'Tiếp tục'}
                    </button>
                  </div>
                </div>
              )}

              {addPatientModalStep === 2 && (
                <div className="animate-in slide-in-from-right-4">
                  <div className="mb-4">
                    <button
                      onClick={() => setAddPatientModalStep(1)}
                      className="flex items-center gap-1 text-[#2563EB] text-sm font-bold hover:text-blue-800 transition"
                    >
                      <ArrowLeft size={16} /> Tra cứu lại
                    </button>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 mb-6 shadow-sm">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-lg mb-1">
                      <CheckCircle2 size={18} className="text-emerald-600" /> {newPatientForm.name}
                    </div>
                    <p className="text-sm text-emerald-700 pl-7">
                      {newPatientForm.dob} • {newPatientForm.cccd}
                    </p>
                  </div>

                  <div className="space-y-4 mb-8">
                    <div className="relative border border-gray-300 rounded-2xl p-1 pt-2 bg-white focus-within:border-[#2563EB] transition-colors">
                      <label className="absolute -top-2.5 left-3 bg-white px-1 text-xs font-semibold text-gray-500">Quan hệ với chủ tài khoản *</label>
                      <div className="flex items-center">
                        <div className="pl-3 text-gray-400"><Users size={20} /></div>
                        <select
                          value={newPatientForm.relationship}
                          onChange={(e) => setNewPatientForm({ ...newPatientForm, relationship: e.target.value })}
                          className="w-full px-3 py-2.5 bg-transparent text-base outline-none font-medium text-gray-900 appearance-none"
                        >
                          <option value="" disabled hidden>Chọn mối quan hệ</option>
                          <option value="Bố">Bố</option>
                          <option value="Mẹ">Mẹ</option>
                          <option value="Vợ">Vợ</option>
                          <option value="Chồng">Chồng</option>
                          <option value="Con">Con</option>
                          <option value="Anh">Anh</option>
                          <option value="Chị">Chị</option>
                          <option value="Em">Em</option>
                          <option value="Ông">Ông</option>
                          <option value="Bà">Bà</option>
                          <option value="Khác">Khác</option>
                        </select>
                        <div className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
                          <ChevronDown size={20} />
                        </div>
                      </div>
                    </div>

                    <div className="relative border border-gray-300 rounded-2xl p-1 pt-2 bg-white focus-within:border-[#2563EB] transition-colors">
                      <label className="absolute -top-2.5 left-3 bg-white px-1 text-xs font-semibold text-gray-500">Số điện thoại *</label>
                      <div className="flex items-center">
                        <div className="pl-3 text-gray-400">
                          <Phone size={20} />
                        </div>
                        <input
                          type="text"
                          value={newPatientForm.phone}
                          maxLength={10}
                          onChange={(e) => setNewPatientForm({ ...newPatientForm, phone: e.target.value })}
                          className="w-full px-3 py-2.5 bg-transparent text-base outline-none font-medium text-gray-900"
                        />
                        {newPatientForm.phone && (
                          <button
                            onClick={() => setNewPatientForm({ ...newPatientForm, phone: '' })}
                            className="pr-3 text-gray-400 hover:text-gray-600"
                          >
                            <X size={18} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex justify-between items-center px-2">
                      <p className="text-xs text-gray-500">Mã OTP sẽ gửi tới số này</p>
                      <p className="text-xs text-gray-400">{newPatientForm.phone.length}/10</p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <button
                      disabled={!newPatientForm.phone || !newPatientForm.relationship || isLinkingPatient}
                      onClick={handleAddNewPatient}
                      className="w-full py-4 bg-[#2563EB] hover:bg-blue-700 text-white font-bold rounded-2xl transition shadow-md flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isLinkingPatient ? <Loader2 size={20} className="animate-spin" /> : null}
                      Xác nhận
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}


    </div>
  );
}
