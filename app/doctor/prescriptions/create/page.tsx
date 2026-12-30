'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft, Search, Plus, Trash2, CheckCircle2, AlertCircle,
  Save, Send, User, Stethoscope, Loader2, X
} from 'lucide-react';
import DoctorSidebar from "@/app/doctor/Sidebar";
import DoctorAccount from "@/components/DoctorAccount";
import { notifyNotificationsUpdated } from "@/lib/notifications-client";
import { getDoctorPrescriptionsData, createFullPrescription } from '@/app/doctor/prescriptions/actions';

function CreatePrescriptionContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  // States
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [notes, setNotes] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [autoCompleteExam, setAutoCompleteExam] = useState(true);

  // Medicines
  const [items, setItems] = useState<any[]>([]);
  const [drugForm, setDrugForm] = useState({ name: '', dosage: '', quantity: '', form: 'Viên', usage: '', frequency: '', duration: '', price: '' });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      const res = await getDoctorPrescriptionsData();
      if (res.success && res.data) {
        setData(res.data);
      } else {
        router.push('/login');
      }
      setIsLoading(false);
    };
    fetchData();
  }, [router]);

  useEffect(() => {
    const pid = searchParams.get('patientId');
    const examId = searchParams.get('examId');
    if (pid) setSelectedPatientId(pid);
    if (examId) setSelectedExamId(examId);
  }, [searchParams]);

  const activePatient = data?.patients?.find((p: any) => p.id.toString() === selectedPatientId);
  const examinations = activePatient?.examinationsAsPatient || [];
  const workflowStatus = activePatient?.workflowStatus;
  const totalMedicinePrice = items.reduce((sum, item) => {
    const unit = parseInt(item.price?.toString().replace(/\D/g, ''), 10) || 0;
    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    return sum + unit * qty;
  }, 0);

  const handleSearchPatient = () => {
    if (!patientSearch.trim()) return;
    const found = data?.patients?.find((p: any) =>
      p.patientProfile?.patientCode === patientSearch.trim()
    );
    if (found) {
      setSelectedPatientId(found.id.toString());
      setErrorMsg('');
    } else {
      setErrorMsg('Không tìm thấy bệnh nhân trong danh sách đã khám của bạn. Vui lòng kiểm tra lại mã.');
    }
  };

  // Auto fill when examination changes
  useEffect(() => {
    if (selectedExamId) {
      const exam = examinations.find((e: any) => e.id.toString() === selectedExamId);
      if (exam) {
        setDiagnosis(exam.diagnosis || '');
        if (exam.followUpDate) {
          let fd = exam.followUpDate;
          if (fd.includes('/')) {
            const [d, m, y] = fd.split('/');
            fd = `${y}-${m}-${d}`;
          }
          setFollowUpDate(fd);
        } else {
          setFollowUpDate('');
        }
      }
    } else {
      setDiagnosis('');
      setFollowUpDate('');
    }
  }, [selectedExamId, examinations]);

  const handleAddDrug = () => {
    if (!drugForm.name || !drugForm.quantity) return;

    // Create combined instruction
    const fullInstruction = [
      drugForm.dosage,
      drugForm.frequency ? `${drugForm.frequency}` : '',
      drugForm.duration ? `trong ${drugForm.duration}` : '',
      drugForm.usage ? `(${drugForm.usage})` : ''
    ].filter(Boolean).join(' - ');

    setItems([...items, { ...drugForm, instructions: fullInstruction }]);
    setDrugForm({ name: '', dosage: '', quantity: '', form: 'Viên', usage: '', frequency: '', duration: '', price: '' });
  };

  const handleRemoveDrug = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const handleSubmit = async (status: 'Nháp' | 'Đã kê') => {
    if (!selectedPatientId) {
      setErrorMsg('Vui lòng chọn bệnh nhân');
      return;
    }
    if (!diagnosis) {
      setErrorMsg('Vui lòng nhập chẩn đoán');
      return;
    }
    if (items.length === 0) {
      setErrorMsg('Vui lòng thêm ít nhất một loại thuốc');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    const res = await createFullPrescription({
      patientId: parseInt(selectedPatientId),
      diagnosis,
      notes,
      status,
      followUpDate,
      items,
      completeExam: status === 'Đã kê' ? autoCompleteExam : false,
    });

    if (res.success) {
      notifyNotificationsUpdated();
      router.push(`/doctor/prescriptions/${res.id}`);
    } else {
      setErrorMsg(res.message);
      setIsSubmitting(false);
    }
  };

  if (isLoading) return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
      <Loader2 className="w-8 h-8 text-[#2563EB] animate-spin" />
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] font-sans text-gray-800">
      <DoctorSidebar activePage="prescriptions-create" />
      <main className="flex-1 flex flex-col h-screen overflow-y-auto">

        <header className="bg-white border-b border-gray-200 px-8 h-20 shrink-0 flex items-center justify-between gap-4 sticky top-0 z-30 shadow-sm">
          <div className="flex items-center gap-4">
            <button onClick={() => router.back()} className="p-2 hover:bg-gray-100 rounded-full transition-colors text-gray-500">
              <ArrowLeft size={20} />
            </button>
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-none mb-1">Tạo đơn thuốc mới</h1>
              <p className="text-[13px] text-gray-500">Quy trình: Chọn bệnh nhân → Chọn lần khám → Thêm thuốc → Phát hành</p>
            </div>
          </div>
          <DoctorAccount
            fullName={data?.doctorInfo?.name}
            specialty={data?.doctorInfo?.specialty}
            avatar={data?.doctorInfo?.avatar}
            showDivider={false}
          />
        </header>

        <div className="p-8 max-w-5xl mx-auto w-full space-y-8">

          {errorMsg && (
            <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 font-bold">
              {errorMsg}
            </div>
          )}

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-lg font-bold text-gray-900 mb-6 flex items-center gap-2">
              <User className="text-[#2563EB]" /> Thông tin Bệnh nhân & Lần khám
            </h2>

            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-bold text-gray-700 mb-2">Chọn Bệnh nhân <span className="text-red-500">*</span></label>
                {!selectedPatientId ? (
                  <div className="relative">
                    <input
                      type="text"
                      value={patientSearch}
                      onChange={(e) => setPatientSearch(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearchPatient()}
                      placeholder="Nhập mã bệnh nhân"
                      className="w-full pl-11 pr-24 py-3 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] transition-all font-medium"
                    />
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <button
                      onClick={handleSearchPatient}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 bg-[#2563EB] text-white px-4 py-1.5 rounded-lg text-sm font-bold hover:bg-blue-700 transition"
                    >
                      Tìm kiếm
                    </button>
                  </div>
                ) : (
                  <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 relative">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-xl shadow-sm">
                          {activePatient?.fullName?.split(' ').slice(-1)[0][0] || '?'}
                        </div>
                        <div>
                          <p className="font-bold text-gray-900 text-lg leading-tight mb-1">{activePatient?.fullName}</p>
                          <div className="flex items-center gap-3 text-xs text-gray-600">
                            <span className="font-semibold text-blue-700 bg-white px-2 py-0.5 rounded shadow-sm">{activePatient?.patientProfile?.patientCode || `BN${activePatient?.id}`}</span>
                            <span>•</span>
                            <span>{activePatient?.gender || 'N/A'} - {activePatient?.dob ? (new Date().getFullYear() - parseInt(activePatient.dob.split('-')[0])) : '?'} tuổi</span>
                            <span>•</span>
                            <span>{activePatient?.phone || 'Chưa có SĐT'}</span>
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setSelectedPatientId('');
                          setPatientSearch('');
                          setSelectedExamId('');
                        }}
                        className="text-gray-400 hover:text-red-500 hover:bg-red-50 p-1.5 rounded-lg transition"
                        title="Chọn bệnh nhân khác"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    {activePatient?.healthMetric?.allergies && activePatient.healthMetric.allergies !== "Không có" && (
                      <div className="mt-3 bg-red-50 text-red-600 text-xs px-3 py-2 rounded-lg border border-red-100 font-medium">
                        <span className="font-bold">⚠️ Tiền sử dị ứng: </span> {activePatient.healthMetric.allergies}
                      </div>
                    )}

                    {workflowStatus && !workflowStatus.hasCheckedIn && (
                      <div className="mt-3 bg-red-50 text-red-700 text-xs px-3 py-2.5 rounded-lg border border-red-200 font-semibold flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                        <span>{workflowStatus.blockedReason || 'Bệnh nhân hiện không có lượt khám hợp lệ với bạn để kê đơn thuốc.'}</span>
                      </div>
                    )}

                    {workflowStatus && workflowStatus.hasCheckedIn && !workflowStatus.canPrescribe && (
                      <div className="mt-3 bg-amber-50 text-amber-800 text-xs px-3 py-2.5 rounded-lg border border-amber-200 font-medium flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                        <span>
                          {!workflowStatus.hasLabOrder
                            ? 'Bệnh nhân chưa có phiếu chỉ định xét nghiệm thuộc lượt khám này của bạn. Vui lòng chỉ định và đánh giá kết quả xét nghiệm trước khi phát hành đơn thuốc.'
                            : 'Bệnh nhân còn xét nghiệm chưa được đánh giá kết quả. Vui lòng hoàn tất đánh giá trước khi phát hành đơn thuốc.'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-bold text-gray-700 mb-2">Chọn Lần khám (Hồ sơ bệnh án)</label>
                <select
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  disabled={!selectedPatientId || examinations.length === 0}
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] transition-all font-medium disabled:opacity-50"
                >
                  <option value="">-- Khám mới --</option>
                  {examinations.map((e: any) => (
                    <option key={e.id} value={e.id}>
                      Ngày: {new Date(e.createdAt).toLocaleDateString('vi-VN')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-6">
              <label className="block text-sm font-bold text-gray-700 mb-2">Chẩn đoán <span className="text-red-500">*</span></label>
              <input
                type="text"
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
                placeholder="VD: Viêm họng cấp"
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] transition-all font-medium"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-lg font-bold text-gray-900 mb-6 flex items-center gap-2">
              <Stethoscope className="text-[#2563EB]" /> Thêm Thuốc
            </h2>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 bg-gray-50 p-5 rounded-xl border border-gray-100 mb-6">
              <div className="col-span-2 md:col-span-3">
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Tên thuốc</label>
                <input type="text" value={drugForm.name} onChange={e => setDrugForm({ ...drugForm, name: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="Paracetamol" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Hàm lượng</label>
                <input type="text" value={drugForm.dosage} onChange={e => setDrugForm({ ...drugForm, dosage: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="500mg" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">SL</label>
                  <input type="number" min="1" value={drugForm.quantity} onChange={e => setDrugForm({ ...drugForm, quantity: parseInt(e.target.value) < 1 ? '1' : e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="10" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Đ.Vị</label>
                  <select value={drugForm.form} onChange={e => setDrugForm({ ...drugForm, form: e.target.value })} className="w-full px-2 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]">
                    <option value="Viên">Viên</option>
                    <option value="Dung dịch">Lọ</option>
                    <option value="Vỉ">Vỉ</option>
                    <option value="Hộp">Hộp</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Liều / lần</label>
                <input type="text" value={drugForm.usage} onChange={e => setDrugForm({ ...drugForm, usage: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="1 viên" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Tần suất</label>
                <input type="text" value={drugForm.frequency} onChange={e => setDrugForm({ ...drugForm, frequency: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="2 lần/ngày" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Thời gian</label>
                <input type="text" value={drugForm.duration} onChange={e => setDrugForm({ ...drugForm, duration: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="5 ngày" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Đơn giá</label>
                <input type="text" value={drugForm.price} onChange={e => setDrugForm({ ...drugForm, price: e.target.value })} className="w-full px-3 py-2 border border-gray-200 rounded-lg outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]" placeholder="5000" />
              </div>
              <div className="flex items-end">
                <button onClick={handleAddDrug} className="w-full bg-[#2563EB] text-white font-bold h-[38px] rounded-lg flex items-center justify-center gap-2 hover:bg-blue-700 transition">
                  <Plus size={16} /> Thêm
                </button>
              </div>
            </div>

            {items.length > 0 ? (
              <div className="border border-gray-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-3">Thuốc</th>
                      <th className="px-4 py-3 text-center">SL</th>
                      <th className="px-4 py-3 text-center">Đơn giá</th>
                      <th className="px-4 py-3">Cách dùng</th>
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-3 font-bold text-gray-900">{item.name} <span className="font-normal text-gray-500 text-xs block">{item.dosage} • {item.form}</span></td>
                        <td className="px-4 py-3 text-center font-black">{item.quantity}</td>
                        <td className="px-4 py-3 text-center text-gray-600 font-medium">{item.price ? `${Number(item.price.toString().replace(/\D/g, '')).toLocaleString('vi-VN')}đ` : '--'}</td>
                        <td className="px-4 py-3 text-gray-700">{item.instructions}</td>
                        <td className="px-4 py-3 text-center">
                          <button onClick={() => handleRemoveDrug(idx)} className="text-red-500 hover:text-red-700 p-1.5 bg-red-50 hover:bg-red-100 rounded-lg transition">
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-4 py-3 bg-blue-50/60 border-t border-gray-200 flex items-center justify-between text-sm">
                  <span className="font-semibold text-gray-600">Tổng tiền thuốc:</span>
                  <span className="font-black text-[#2563EB] text-base">{totalMedicinePrice.toLocaleString('vi-VN')} ₫</span>
                </div>
              </div>
            ) : (
              <div className="text-center py-8 text-gray-400 border border-dashed border-gray-200 rounded-xl bg-gray-50/50">
                Chưa có thuốc nào được thêm.
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-bold text-gray-700 mb-2">Ghi chú / Lời dặn</label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Dặn dò bệnh nhân..."
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] transition-all font-medium resize-none"
                ></textarea>
              </div>
              <div className="flex flex-col justify-end h-full pt-2 gap-4">
                <label className="flex items-start gap-3 p-3.5 rounded-xl bg-blue-50/70 border border-blue-100 cursor-pointer hover:bg-blue-50 transition">
                  <input
                    type="checkbox"
                    checked={autoCompleteExam}
                    onChange={(e) => setAutoCompleteExam(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#2563EB] focus:ring-[#2563EB] cursor-pointer"
                  />
                  <div>
                    <p className="text-sm font-bold text-gray-900">
                      Tự động kết thúc lượt khám & báo quầy Lễ tân
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Chuyển trạng thái lịch hẹn sang Đã khám và gửi thông báo chốt hàng đợi khi phát hành đơn thuốc.
                    </p>
                  </div>
                </label>

                <div className="flex gap-4 mt-auto">
                  <button
                    onClick={() => handleSubmit('Nháp')}
                    disabled={isSubmitting || (Boolean(workflowStatus) && !workflowStatus.hasCheckedIn)}
                    className="flex-1 border-2 border-gray-200 text-gray-700 font-bold py-3.5 rounded-xl hover:border-gray-300 hover:bg-gray-50 transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Save size={20} /> Lưu nháp
                  </button>
                  <button
                    onClick={() => handleSubmit('Đã kê')}
                    disabled={isSubmitting || (Boolean(workflowStatus) && !workflowStatus.canPrescribe)}
                    className="flex-[2] bg-[#2563EB] text-white font-bold py-3.5 rounded-xl hover:bg-blue-700 transition shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? <Loader2 className="animate-spin" size={20} /> : <Send size={20} />}
                    Phát hành đơn thuốc
                  </button>
                </div>
              </div>
            </div>
          </div>

        </div>
      </main>
    </div>
  );
}

export default function CreatePrescriptionPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-slate-50"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>}>
      <CreatePrescriptionContent />
    </Suspense>
  );
}
