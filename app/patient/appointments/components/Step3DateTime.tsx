import React from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Clock, Check, MapPin, Edit3, AlertTriangle } from 'lucide-react';
import { bookingTimesOverlap, generateRequestId, isFutureBooking, storedBookingDate, vietnamDateTime } from '@/lib/booking-utils';

interface ActivePatientBooking {
  patientId: number;
  doctorId: number;
  doctorName?: string;
  specialty?: string;
  date: string;
  time: string;
  appointmentCode: string | null;
  status: string;
}

const isCompletedBookingStatus = (status: string | null | undefined) =>
  ['HOÀN THÀNH', 'Đã khám'].includes((status || '').trim());

interface Step3DateTimeProps {
  setStep: (step: number) => void;
  patients: any[];
  setPatients: (patients: any[]) => void;
  activePatientId: number;
  bookingData: any;
  setBookingData: (data: any) => void;
  bookingMethod: string | null;
  bookedTimes: string[];
  doctorSchedules?: any[];
  patientActiveBookings?: ActivePatientBooking[];
}

export default function Step3DateTime({
  setStep, patients, setPatients, activePatientId, bookingData, setBookingData, bookingMethod, bookedTimes, doctorSchedules, patientActiveBookings = []
}: Step3DateTimeProps) {
  const activePatient = patients.find(p => p.id === activePatientId);
  const hasSelectedTime = !!activePatient?.time;
  const [isEditingTime, setIsEditingTime] = React.useState(!hasSelectedTime);

  const selectedDoctorDuplicateBooking =
    bookingData.date && activePatient?.doctorId
      ? patientActiveBookings.find(
          b =>
            b.patientId === activePatientId &&
            b.doctorId === activePatient.doctorId &&
            b.date === bookingData.date
        ) || null
      : null;

  const selectedUnfinishedSameDayBooking = bookingData.date
    ? patientActiveBookings.find(
        b =>
          b.patientId === activePatientId &&
          b.date === bookingData.date &&
          !isCompletedBookingStatus(b.status)
      ) || null
    : null;

  const selectedBlockingBooking = selectedDoctorDuplicateBooking || selectedUnfinishedSameDayBooking;

  const morningTimes: string[] = [];
  for (let h = 6; h <= 11; h++) {
    for (let m = (h === 6 ? 15 : 0); m < 60; m += 15) {
      if (h === 11 && m > 45) break;
      morningTimes.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    }
  }

  const afternoonTimes: string[] = [];
  for (let h = 13; h <= 16; h++) {
    for (let m = (h === 13 ? 30 : 0); m < 60; m += 15) {
      if (h === 16 && m > 15) break;
      afternoonTimes.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    }
  }

  return (
    <div className="p-8 flex-1 flex flex-col animate-in slide-in-from-right-8">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => setStep(2)} className="p-2 bg-gray-50 hover:bg-gray-100 rounded-full text-gray-600 transition"><ArrowLeft size={20} /></button>
        <h2 className="text-2xl font-black text-gray-900 flex items-center gap-2">
          <CalendarDays className="text-[#2563EB]" size={28} /> Chọn ngày và giờ khám
        </h2>
      </div>

      <div className="mb-6">
        <p className="text-gray-600">Bệnh nhân: <strong className="text-gray-900">{patients.find(p => p.id === activePatientId)?.name}</strong></p>
        {bookingMethod === 'specialty' && (
          <p className="text-gray-600">Theo chuyên khoa: <strong className="text-gray-900">{bookingData.specialty}</strong></p>
        )}
        {bookingMethod === 'doctor' && (
          <p className="text-gray-600">Theo bác sĩ: <strong className="text-gray-900 uppercase">{bookingData.doctor}</strong></p>
        )}
        {bookingMethod === 'clinic' && (
          <p className="text-gray-600">Theo phòng khám: <strong className="text-gray-900">{bookingData.specialty}</strong></p>
        )}
      </div>

      <div className="space-y-6">
        <div>
          <h3 className="font-bold text-[#2563EB] mb-3 text-lg">Chọn ngày khám:</h3>
          <div className="flex gap-3 overflow-x-auto pb-4 custom-scrollbar" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
            {(() => {
              const dates = [...new Set((doctorSchedules || []).filter(s => JSON.parse(s.timeSlots || '[]').length > 0).map(s => s.date as string))].sort();
              const daysArray = dates.map(dateString => ({
                dateString,
                displayDay: dateString === vietnamDateTime().date ? 'Hôm nay' : new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(`${dateString}T00:00:00+07:00`)),
                displayDate: storedBookingDate(dateString).slice(0, 5),
              }));

              if (daysArray.length === 0) {
                return <div className="text-gray-500 italic p-4 w-full text-center bg-gray-50 rounded-xl">Hiện tại không có lịch khám trống. Vui lòng quay lại và chọn tiêu chí khác.</div>;
              }

              return daysArray.map(({ dateString, displayDay, displayDate }) => {
                const isSelected = bookingData.date === dateString;
                const hasUnfinishedOnDate = patientActiveBookings.some(
                  b =>
                    b.patientId === activePatientId &&
                    b.date === dateString &&
                    !isCompletedBookingStatus(b.status)
                );
                return (
                  <div
                    key={dateString}
                    onClick={() => {
                      setBookingData({ ...bookingData, date: dateString });
                      // Reset time if it's not available in the new date
                      setPatients(patients.map(p => ({ ...p, time: '', scheduleId: undefined, requestId: undefined })));
                      setIsEditingTime(true);
                    }}
                    className={`flex flex-col items-center justify-center shrink-0 w-[85px] h-[95px] rounded-2xl cursor-pointer transition-all border-2 ${isSelected ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-md transform scale-105' : hasUnfinishedOnDate ? 'bg-amber-50/70 border-amber-300 text-amber-800 hover:border-amber-400' : 'bg-white border-gray-200 text-gray-700 hover:border-[#2563EB] hover:text-[#2563EB]'}`}
                  >
                    <span className={`text-sm font-bold mb-1 ${isSelected ? 'text-blue-100' : hasUnfinishedOnDate ? 'text-amber-700' : 'text-gray-500'}`}>{displayDay}</span>
                    <span className="font-black text-xl">{displayDate}</span>
                    {hasUnfinishedOnDate && (
                      <span className={`text-[10px] font-bold mt-0.5 ${isSelected ? 'text-amber-200' : 'text-amber-600'}`}>Đã có lịch</span>
                    )}
                  </div>
                )
              });
            })()}
          </div>
          <style dangerouslySetInnerHTML={{
            __html: `
            .custom-scrollbar::-webkit-scrollbar { height: 6px; }
            .custom-scrollbar::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 4px; margin-top: 4px; }
            .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
            .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
          `}} />
        </div>

        <div className={`transition-opacity ${bookingData.date ? 'opacity-100' : 'opacity-40 pointer-events-none'}`}>
          <h3 className="font-bold text-[#2563EB] mb-3 text-lg">Giờ khám:</h3>

          {selectedBlockingBooking && !isEditingTime && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm font-medium text-amber-800">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
              <span>
                {selectedDoctorDuplicateBooking
                  ? `Bệnh nhân ${activePatient?.name || ''} đã có lịch hẹn với bác sĩ này vào khung giờ ${selectedDoctorDuplicateBooking.time} ngày ${storedBookingDate(bookingData.date)}. Mỗi bệnh nhân chỉ được đặt 1 khung giờ với cùng một bác sĩ trong cùng ngày — vui lòng chọn ngày khác hoặc bác sĩ khác.`
                  : `Bệnh nhân ${activePatient?.name || ''} hiện đang có lịch hẹn chưa hoàn thành vào ngày ${storedBookingDate(bookingData.date)} lúc ${selectedBlockingBooking.time} với BS. ${(selectedBlockingBooking.doctorName || 'khác').replace(/^BS\.?\s*/i, '').trim()}${selectedBlockingBooking.appointmentCode ? ` (mã ${selectedBlockingBooking.appointmentCode})` : ''}. Vui lòng hoàn tất lượt khám hiện tại hoặc hủy lịch cũ trước khi đặt thêm lịch trong cùng ngày.`}
              </span>
            </div>
          )}

          {patients.find(p => p.id === activePatientId)?.time ? (
            <div className="mb-6">
              <div className="p-4 rounded-xl border-2 border-[#2563EB] bg-blue-50/50 flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <Clock className="text-[#2563EB]" size={24} />
                  <div>
                    <p className="text-2xl font-black text-[#2563EB]">{patients.find(p => p.id === activePatientId)?.time?.split(' - ')[0]}</p>
                    <p className="text-sm text-gray-600 font-medium">Ngày: {bookingData.date.split('-').reverse().join('/')}</p>
                  </div>
                </div>
                <div className="w-8 h-8 bg-[#2563EB] rounded-full text-white flex items-center justify-center"><Check size={20} strokeWidth={3} /></div>
              </div>
              
              {!isEditingTime && (
                <button 
                  onClick={() => setIsEditingTime(true)}
                  className="w-full py-3 bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 font-bold rounded-xl transition flex items-center justify-center gap-2"
                >
                  <Edit3 size={18} /> Đổi giờ khám
                </button>
              )}
            </div>
          ) : null}

          {isEditingTime && (
          <div className="space-y-8 animate-in fade-in slide-in-from-top-2">
            {(!doctorSchedules || doctorSchedules.length === 0) ? (
              <div className="text-gray-400 italic text-sm py-4">Vui lòng chọn ngày khám để xem các ca trống</div>
            ) : (() => {
              const schedulesForDate = doctorSchedules.filter(s => s.date === bookingData.date);
              if (schedulesForDate.length === 0) {
                return <div className="text-gray-400 italic text-sm py-4">Không có lịch khám trong ngày này</div>;
              }

              return schedulesForDate.map(schedule => {
                let parsedTimeSlots = [];
                try {
                  parsedTimeSlots = typeof schedule.timeSlots === 'string' ? JSON.parse(schedule.timeSlots) : schedule.timeSlots;
                } catch (e) {
                  parsedTimeSlots = [];
                }
                
                // Bước 3a (Giao diện): Lọc lại danh sách khung giờ chưa qua bằng isFutureBooking() (lib/booking-utils.ts)
                // -> VD: đúng 08:30 hôm nay thì ca "08:30" bị loại ngay ở allTimes, chỉ còn các ca sau 08:30
                const allTimes = (Array.isArray(parsedTimeSlots) ? parsedTimeSlots : []).filter((time: string) => isFutureBooking(schedule.date, time));
                
                // Bước 3b (Giao diện): Chia các khung giờ CÒN LẠI trong allTimes thành 3 buổi
                // - Buổi sáng (morningTimes): giờ < 12 (chỉ còn các ca chưa qua từ trước 12h)
                const morningTimes = allTimes.filter((t: string) => parseInt(t.split(':')[0]) < 12);
                // - Buổi chiều (afternoonTimes): từ 12h đến trước 18h
                const afternoonTimes = allTimes.filter((t: string) => {
                  const hour = parseInt(t.split(':')[0]);
                  return hour >= 12 && hour < 18;
                });
                // - Buổi tối (eveningTimes): từ 18h trở đi
                const eveningTimes = allTimes.filter((t: string) => parseInt(t.split(':')[0]) >= 18);
                // Bước 3c (Giao diện): Danh sách khung giờ đã có người đặt trước để làm mờ và khóa nút
                const bookedTimes = schedule.bookedTimes || [];
                
                const clinicInfo = schedule.clinic 
                  ? `${schedule.clinic.name}${schedule.clinic.roomNumber ? ` (P. ${schedule.clinic.roomNumber})` : ''}`
                  : `Phòng khám ${schedule.doctor?.doctorProfile?.specialty?.name || bookingData.specialty || 'Đa khoa'}`;
                
                const docName = schedule.doctor?.fullName || bookingData.doctor;
                const cleanDocName = (docName || '').replace(/^BS\.?\s*/i, '').trim() || docName;

                // Kiểm tra bệnh nhân hiện tại đã có lịch hẹn với CÙNG bác sĩ hoặc đang có lịch CHƯA HOÀN THÀNH với bác sĩ khác trong cùng ngày chưa
                const existingSameDoctorBooking = patientActiveBookings.find(
                  b =>
                    b.patientId === activePatientId &&
                    b.doctorId === schedule.doctorId &&
                    b.date === schedule.date
                );
                const existingUnfinishedOtherDoctorBooking = !existingSameDoctorBooking
                  ? patientActiveBookings.find(
                      b =>
                        b.patientId === activePatientId &&
                        b.doctorId !== schedule.doctorId &&
                        b.date === schedule.date &&
                        !isCompletedBookingStatus(b.status)
                    )
                  : null;

                const sameDoctorBlockedReason = existingSameDoctorBooking
                  ? `Bệnh nhân ${activePatient?.name || ''} đã có lịch hẹn với BS. ${cleanDocName} vào khung giờ ${existingSameDoctorBooking.time} ngày ${storedBookingDate(schedule.date)}${existingSameDoctorBooking.appointmentCode ? ` (mã ${existingSameDoctorBooking.appointmentCode})` : ''}. Mỗi bệnh nhân chỉ được đặt 1 khung giờ với cùng một bác sĩ trong cùng ngày — vui lòng chọn ngày khác hoặc bác sĩ khác.`
                  : existingUnfinishedOtherDoctorBooking
                    ? `Bệnh nhân ${activePatient?.name || ''} hiện đang có lịch hẹn chưa hoàn thành vào ngày ${storedBookingDate(schedule.date)} lúc ${existingUnfinishedOtherDoctorBooking.time} với BS. ${(existingUnfinishedOtherDoctorBooking.doctorName || 'khác').replace(/^BS\.?\s*/i, '').trim()}${existingUnfinishedOtherDoctorBooking.specialty ? ` (${existingUnfinishedOtherDoctorBooking.specialty})` : ''}${existingUnfinishedOtherDoctorBooking.appointmentCode ? ` — mã ${existingUnfinishedOtherDoctorBooking.appointmentCode}` : ''}. Vui lòng hoàn tất lượt khám hiện tại hoặc hủy lịch cũ trước khi đặt thêm lịch với bác sĩ khác trong cùng ngày.`
                    : null;

                const isTimeConflictForPatient = (time: string) =>
                  Boolean(existingSameDoctorBooking) ||
                  Boolean(existingUnfinishedOtherDoctorBooking) ||
                  patientActiveBookings.some(
                    b =>
                      b.patientId === activePatientId &&
                      b.date === schedule.date &&
                      bookingTimesOverlap(b.time, time)
                  );

                if (morningTimes.length === 0 && afternoonTimes.length === 0 && eveningTimes.length === 0) {
                  return (
                    <div key={schedule.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden mb-6 p-5 text-center text-gray-500 italic">
                      Bác sĩ {docName} đã hết ca khám trống hoặc đã qua giờ nhận đăng ký trong ngày hôm nay.
                    </div>
                  );
                }

                return (
                  <div key={schedule.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden mb-6">
                    {/* Header: Cơ sở và Bác sĩ */}
                    <div className="bg-gray-50/80 p-4 border-b border-gray-100">
                      <div className="flex items-center gap-2 mb-2">
                        <MapPin className="text-blue-600" size={18} />
                        <h4 className="font-bold text-blue-700">{bookingData.facility || 'Cơ sở chính'}</h4>
                      </div>
                      <div className="flex items-center gap-2 pl-1">
                        <div className="w-5 h-5 bg-gray-400 text-white rounded flex items-center justify-center text-[12px] shrink-0">+</div>
                        <p className="font-bold text-gray-800 text-[15px]">
                          {clinicInfo} <span className="mx-2 text-gray-300">•</span> <span className="text-[#2563EB] uppercase">{docName}</span>
                        </p>
                      </div>
                    </div>

                    <div className="p-5">
                      {sameDoctorBlockedReason && (
                        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm font-medium text-amber-800">
                          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                          <span>{sameDoctorBlockedReason}</span>
                        </div>
                      )}
                      {/* Bước 4 (Hiển thị nút chọn giờ): Chỉ vẽ các ca còn lại sau Bước 1–3; khóa nút nếu đã có người đặt (isBooked) */}
                      {/* Buổi sáng */}
                      {morningTimes.length > 0 && (
                        <div className="mb-6">
                          <div className="flex items-center gap-2 mb-3">
                            <span className="text-xl">🌅</span>
                            <h4 className="font-bold text-[#2563EB] text-lg">Buổi sáng</h4>
                          </div>
                          <div className="flex gap-3 overflow-x-auto pb-3 custom-scrollbar">
                            {morningTimes.map((time: string) => {
                              // Kiểm tra ca đã bị đặt trên DB, trùng giờ với người thân khác đang chọn cùng đợt, hoặc bệnh nhân đã có lịch với bác sĩ này trong ngày
                              const isBooked =
                                bookedTimes.includes(time) ||
                                isTimeConflictForPatient(time) ||
                                patients.some(p => p.id !== activePatientId && p.doctorId === schedule.doctorId && bookingTimesOverlap(p.time, time));
                              const pData = patients.find(p => p.id === activePatientId);
                              // Đánh dấu nút đang được bệnh nhân hiện tại chọn
                              const isSelected = !isBooked && pData?.time === time && pData?.doctorId === schedule.doctorId;
                              
                              return (
                                <button
                                  key={time}
                                  disabled={isBooked}
                                  title={sameDoctorBlockedReason || undefined}
                                  onClick={() => {
                                    // Lưu giờ, lịch trực, bác sĩ, phòng khám và sinh requestId chống đặt trùng khi bấm chọn
                                    setPatients(patients.map(p => p.id === activePatientId ? { 
                                      ...p, time, scheduleId: schedule.id, requestId: generateRequestId(),
                                      specialty: schedule.doctor?.doctorProfile?.specialty?.name || bookingData.specialty,
                                      doctorPrice: schedule.doctor?.doctorProfile?.price || 0, room: schedule.clinic?.name || '',
                                      doctorId: schedule.doctorId, 
                                      doctor: schedule.doctor?.fullName,
                                      facility: bookingData.facility || 'Cơ sở chính'
                                    } : p));
                                    setIsEditingTime(false);
                                  }}
                                  className={`shrink-0 min-w-[100px] py-2.5 rounded-xl text-sm font-bold transition-all border-2 flex items-center justify-center gap-1.5 ${isSelected
                                    ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-md transform scale-105'
                                    : isBooked
                                      ? 'bg-gray-100 text-gray-400 border-gray-100 cursor-not-allowed'
                                      : 'bg-white text-gray-700 border-gray-200 hover:border-[#2563EB] hover:text-[#2563EB]'
                                    }`}
                                >
                                  <Clock size={14} className={isSelected ? 'text-blue-100' : 'text-gray-400'} /> {time}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {/* Bước 4 (tiếp): Vẽ các nút chọn giờ Buổi chiều (cùng cơ chế khóa isBooked & lưu lựa chọn như Buổi sáng) */}
                      {afternoonTimes.length > 0 && (
                        <div className={morningTimes.length > 0 ? "mt-6" : ""}>
                          <div className="flex items-center gap-2 mb-3">
                            <span className="text-xl">🌇</span>
                            <h4 className="font-bold text-[#ea580c] text-lg">Buổi chiều</h4>
                          </div>
                          <div className="flex gap-3 overflow-x-auto pb-3 custom-scrollbar">
                            {afternoonTimes.map((time: string) => {
                              const isBooked =
                                bookedTimes.includes(time) ||
                                isTimeConflictForPatient(time) ||
                                patients.some(p => p.id !== activePatientId && p.doctorId === schedule.doctorId && bookingTimesOverlap(p.time, time));
                              const pData = patients.find(p => p.id === activePatientId);
                              const isSelected = !isBooked && pData?.time === time && pData?.doctorId === schedule.doctorId;
                              
                              return (
                                <button
                                  key={time}
                                  disabled={isBooked}
                                  title={sameDoctorBlockedReason || undefined}
                                  onClick={() => {
                                    setPatients(patients.map(p => p.id === activePatientId ? { 
                                      ...p, time, scheduleId: schedule.id, requestId: generateRequestId(),
                                      specialty: schedule.doctor?.doctorProfile?.specialty?.name || bookingData.specialty,
                                      doctorPrice: schedule.doctor?.doctorProfile?.price || 0, room: schedule.clinic?.name || '',
                                      doctorId: schedule.doctorId, 
                                      doctor: schedule.doctor?.fullName,
                                      facility: bookingData.facility || 'Cơ sở chính'
                                    } : p));
                                    setIsEditingTime(false);
                                  }}
                                  className={`shrink-0 min-w-[100px] py-2.5 rounded-xl text-sm font-bold transition-all border-2 flex items-center justify-center gap-1.5 ${isSelected
                                    ? 'bg-[#ea580c] text-white border-[#ea580c] shadow-md transform scale-105'
                                    : isBooked
                                      ? 'bg-gray-100 text-gray-400 border-gray-100 cursor-not-allowed'
                                      : 'bg-white text-gray-700 border-gray-200 hover:border-[#ea580c] hover:text-[#ea580c]'
                                    }`}
                                >
                                  <Clock size={14} className={isSelected ? 'text-orange-100' : 'text-gray-400'} /> {time}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {/* Bước 4 (tiếp): Vẽ các nút chọn giờ Buổi tối (cùng cơ chế khóa isBooked & lưu lựa chọn như Buổi sáng) */}
                      {eveningTimes.length > 0 && (
                        <div className={(morningTimes.length > 0 || afternoonTimes.length > 0) ? "mt-6" : ""}>
                          <div className="flex items-center gap-2 mb-3">
                            <span className="text-xl">🌙</span>
                            <h4 className="font-bold text-[#6D28D9] text-lg">Buổi tối</h4>
                          </div>
                          <div className="flex gap-3 overflow-x-auto pb-3 custom-scrollbar">
                            {eveningTimes.map((time: string) => {
                              const isBooked =
                                bookedTimes.includes(time) ||
                                isTimeConflictForPatient(time) ||
                                patients.some(p => p.id !== activePatientId && p.doctorId === schedule.doctorId && bookingTimesOverlap(p.time, time));
                              const pData = patients.find(p => p.id === activePatientId);
                              const isSelected = !isBooked && pData?.time === time && pData?.doctorId === schedule.doctorId;
                              
                              return (
                                <button
                                  key={time}
                                  disabled={isBooked}
                                  title={sameDoctorBlockedReason || undefined}
                                  onClick={() => {
                                    setPatients(patients.map(p => p.id === activePatientId ? { 
                                      ...p, time, scheduleId: schedule.id, requestId: generateRequestId(),
                                      specialty: schedule.doctor?.doctorProfile?.specialty?.name || bookingData.specialty,
                                      doctorPrice: schedule.doctor?.doctorProfile?.price || 0, room: schedule.clinic?.name || '',
                                      doctorId: schedule.doctorId, 
                                      doctor: schedule.doctor?.fullName,
                                      facility: bookingData.facility || 'Cơ sở chính'
                                    } : p));
                                    setIsEditingTime(false);
                                  }}
                                  className={`shrink-0 min-w-[100px] py-2.5 rounded-xl text-sm font-bold transition-all border-2 flex items-center justify-center gap-1.5 ${isSelected
                                    ? 'bg-[#6D28D9] text-white border-[#6D28D9] shadow-md transform scale-105'
                                    : isBooked
                                      ? 'bg-gray-100 text-gray-400 border-gray-100 cursor-not-allowed'
                                      : 'bg-white text-gray-700 border-gray-200 hover:border-[#6D28D9] hover:text-[#6D28D9]'
                                    }`}
                                >
                                  <Clock size={14} className={isSelected ? 'text-purple-100' : 'text-gray-400'} /> {time}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              });
            })()}
          </div>
          )}
        </div>
      </div>

      <div className="mt-8 flex justify-end">
        <button
          disabled={!bookingData.date || !activePatient?.time || Boolean(selectedBlockingBooking)}
          onClick={() => setStep(4)}
          className="bg-[#2563EB] text-white px-8 py-3 rounded-xl font-bold hover:bg-blue-700 shadow-md transition-all flex items-center gap-2 disabled:opacity-50"
        >
          Tiếp tục <ArrowRight size={18} />
        </button>
      </div>
    </div>
  );
}
