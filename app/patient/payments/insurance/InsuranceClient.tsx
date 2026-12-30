'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Clock, Download, Info, Loader2, Pencil, Plus, ShieldCheck } from 'lucide-react';
import PatientSidebar from '@/app/patient/Sidebar';
import { normalizeBookingDate } from '@/lib/booking-utils';
import { getInsuranceBenefit, INSURANCE_BENEFIT_SOURCES, INSURANCE_PARTICIPANT_GROUPS } from '@/lib/insurance-benefits';
import { getInsuranceData, updatePatientInsurance } from './actions';
import PatientAccount from '@/components/PatientAccount';
import NotificationBell from '@/components/NotificationBell';
import { notifyNotificationsUpdated } from '@/lib/notifications-client';

type InsuranceResult = Awaited<ReturnType<typeof getInsuranceData>>;
type InsuranceData = Extract<InsuranceResult, { success: true }>['data'];

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const fieldClass = 'mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
const statusClasses = {
  paid: 'bg-green-50 text-green-700',
  pending: 'bg-amber-50 text-amber-800',
  cancelled: 'bg-gray-100 text-gray-600',
};

function formatDate(value: string) {
  const normalized = normalizeBookingDate(value);
  return normalized ? normalized.split('-').reverse().join('/') : value || 'Chưa cập nhật';
}

export default function InsuranceClient({ initialResult }: { initialResult: InsuranceResult }) {
  const router = useRouter();
  const [data, setData] = useState<InsuranceData | null>(initialResult.success ? initialResult.data : null);
  const [error, setError] = useState(initialResult.success ? '' : initialResult.message);
  const [isLoading, setIsLoading] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [cardForm, setCardForm] = useState({ cardNumber: '', registrationPlace: '', groupCode: '' });
  const [saveError, setSaveError] = useState('');
  const [message, setMessage] = useState('');

  async function loadData(year?: number) {
    if (isLoading || isSaving) return;
    setIsLoading(true);
    setError('');
    try {
      const result = await getInsuranceData(year);
      if (result.success) {
        setData(result.data);
        setShowAll(false);
      } else if (result.code === 'AUTH_REQUIRED') {
        router.replace('/login');
      } else {
        setError(result.message);
      }
    } catch {
      setError('Không thể tải thông tin bảo hiểm. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  }

  function editCard() {
    if (!data) return;
    setCardForm({
      cardNumber: data.insuranceInfo.cardNumber,
      registrationPlace: data.insuranceInfo.registrationPlace,
      groupCode: data.insuranceInfo.groupCode,
    });
    setSaveError('');
    setMessage('');
    setIsEditing(true);
  }

  async function saveCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving || isLoading) return;
    setIsSaving(true);
    setSaveError('');
    try {
      const result = await updatePatientInsurance(cardForm);
      if (result.success) {
        setData(previous => previous ? {
          ...previous,
          insuranceInfo: result.data,
          verificationInfo: result.verificationInfo ?? previous.verificationInfo,
        } : previous);
        setIsEditing(false);
        setMessage(result.message);
        // Gửi sự kiện cập nhật để chuông thông báo hiển thị ngay thông báo cập nhật BHYT
        notifyNotificationsUpdated();
      } else if (result.code === 'AUTH_REQUIRED') {
        router.replace('/login');
      } else {
        setSaveError(result.message);
      }
    } catch {
      setSaveError('Không thể lưu thông tin thẻ. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  }

  function exportHistory() {
    if (!data) return;
    const rows = [
      ['Mã hóa đơn', 'Ngày khám', 'Phòng khám', 'Bác sĩ', 'Dịch vụ', 'Tổng chi phí', 'BHYT giảm trừ', 'Phần bệnh nhân', 'Trạng thái'],
      ...data.usageHistory.map(item => [item.invoiceCode, formatDate(item.date), item.clinic, item.doctor, item.service, item.totalCost, item.insuranceDeduction, item.patientAmount, item.status]),
    ];
    const csv = rows.map(row => row.map(value => {
      const text = String(value);
      const safeText = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safeText.replace(/"/g, '""')}"`;
    }).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `lich-su-bhyt-${data.overview.year}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const visibleHistory = showAll ? data?.usageHistory : data?.usageHistory.slice(0, 5);
  const selectedBenefit = getInsuranceBenefit(cardForm.groupCode, data?.policyDate || '2026-01-01');

  return (
    <div className="flex min-h-screen overflow-hidden bg-[#F8FAFC] font-sans text-gray-800">
      <PatientSidebar activePage="insurance" />
      <main className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-20 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 sm:px-8 z-30">
          <div className="ml-auto flex items-center gap-5">
            <NotificationBell />
            {data && (
              <PatientAccount fullName={data.patientInfo.name} />
            )}
          </div>
        </header>

        <div aria-busy={isLoading} className="flex-1 overflow-y-auto p-4 sm:p-8">
          <div className="mx-auto max-w-7xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-gray-900">Bảo hiểm y tế</h1>
                <p className="mt-1 text-sm text-gray-500">Thông tin thẻ và các hóa đơn có giảm trừ BHYT.</p>
              </div>
              {data && !isEditing && (
                <button disabled={isLoading} onClick={editCard} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                  {data.insuranceInfo.cardNumber ? <Pencil size={16} /> : <Plus size={16} />}
                  {data.insuranceInfo.cardNumber ? 'Cập nhật thẻ' : 'Thêm thẻ BHYT'}
                </button>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                <p>{error}</p>
                <button disabled={isLoading || isSaving} onClick={() => loadData(data?.overview.year)} className="mt-2 font-bold underline disabled:opacity-50">Thử lại</button>
              </div>
            )}
            {message && <p role="status" className="rounded-xl bg-green-50 p-4 text-sm text-green-700">{message}</p>}
            {isLoading && <p role="status" className="flex items-center gap-2 text-sm text-blue-600"><Loader2 size={16} className="animate-spin" />Đang tải dữ liệu...</p>}

            {data && (
              <>
                <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
                  {isEditing ? (
                    <form onSubmit={saveCard}>
                      <h2 className="mb-5 text-lg font-bold text-gray-900">Thông tin thẻ BHYT</h2>
                      <fieldset disabled={isSaving || isLoading} className="grid gap-5 sm:grid-cols-2 disabled:opacity-60">
                        <label className="text-sm font-semibold text-gray-700">
                          Mã thẻ BHYT
                          <input required name="cardNumber" maxLength={50} autoComplete="off" value={cardForm.cardNumber} onChange={event => setCardForm({ ...cardForm, cardNumber: event.target.value })} className={fieldClass} />
                        </label>
                        <label className="text-sm font-semibold text-gray-700">
                          Nơi đăng ký khám chữa bệnh ban đầu
                          <input name="registrationPlace" maxLength={100} value={cardForm.registrationPlace} onChange={event => setCardForm({ ...cardForm, registrationPlace: event.target.value })} className={fieldClass} />
                        </label>
                        <label className="text-sm font-semibold text-gray-700">
                          Nhóm đối tượng tham gia BHYT
                          <select id="insurance-group" name="groupCode" value={cardForm.groupCode} onChange={event => setCardForm({ ...cardForm, groupCode: event.target.value })} className={fieldClass}>
                            <option value="">Chưa xác định nhóm đối tượng</option>
                            {[100, 95, 80].map(percent => (
                              <optgroup key={percent} label={`Nhóm hưởng ${percent}%`}>
                                {INSURANCE_PARTICIPANT_GROUPS.filter(group => getInsuranceBenefit(group.code, data.policyDate)?.coveragePercent === percent).map(group => <option key={group.code} value={group.code}>{group.label}</option>)}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                        <div className="text-sm font-semibold text-gray-700">
                          <p id="insurance-coverage-label">Mức hưởng theo nhóm đối tượng</p>
                          <output htmlFor="insurance-group" aria-labelledby="insurance-coverage-label" aria-live="polite" className="mt-2 flex min-h-12 items-center rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-lg font-bold text-blue-700">
                            {selectedBenefit ? `${selectedBenefit.coveragePercent}%` : 'Chưa xác định'}
                          </output>
                        </div>
                      </fieldset>
                      <p className="mt-4 text-sm text-gray-500">Khai báo nhóm theo thông tin thẻ. Nếu thuộc nhiều nhóm, khai báo nhóm có quyền lợi cao nhất.</p>
                      <p className="mt-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2">
                        <Info size={16} className="shrink-0 mt-0.5" />
                        <span>Sau khi thêm hoặc chỉnh sửa mã thẻ / nhóm đối tượng, thẻ sẽ chuyển sang trạng thái <strong>Chờ lễ tân xác minh</strong>. Mức hưởng BHYT chỉ được áp dụng cho các lượt khám mới sau khi Lễ tân xác minh tại quầy, không tự động thay đổi các hóa đơn đã phát hành.</span>
                      </p>
                      {saveError && <p role="alert" className="mt-4 text-sm text-red-600">{saveError}</p>}
                      <div className="mt-6 flex justify-end gap-3">
                        <button type="button" disabled={isSaving} onClick={() => setIsEditing(false)} className="rounded-xl border border-gray-200 px-5 py-3 text-sm font-bold text-gray-600 disabled:opacity-50">Hủy</button>
                        <button disabled={isSaving || isLoading} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                          {isSaving && <Loader2 size={16} className="animate-spin" />}{isSaving ? 'Đang lưu...' : 'Lưu thông tin'}
                        </button>
                      </div>
                    </form>
                  ) : data.insuranceInfo.cardNumber ? (
                    <div className="grid gap-8 lg:grid-cols-2">
                      <div className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50 to-white p-6">
                        <div className="mb-6 flex items-center gap-3 text-blue-700"><ShieldCheck size={30} /><h2 className="text-lg font-bold">Thẻ bảo hiểm y tế</h2></div>
                        <p className="text-sm text-gray-500">Mã thẻ BHYT</p>
                        <p className="mt-2 break-all text-2xl font-bold tracking-wide text-blue-700">{data.insuranceInfo.cardNumber}</p>
                        <p className="mt-5 text-lg font-bold uppercase text-gray-900">{data.patientInfo.name}</p>
                        <p className="mt-2 text-sm text-gray-600">Ngày sinh {formatDate(data.patientInfo.dob)}</p>
                        {data.verificationInfo?.status === 'VERIFIED' ? (
                          <span className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700">
                            <CheckCircle2 size={14} /> Đã xác minh bởi Lễ tân
                          </span>
                        ) : (
                          <span className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-amber-100 border border-amber-200 px-3 py-1 text-xs font-bold text-amber-800">
                            <Clock size={14} /> Chờ lễ tân xác minh tại quầy
                          </span>
                        )}
                        {data.verificationInfo?.status !== 'VERIFIED' && (
                          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-800 leading-relaxed">
                            Vui lòng xuất trình thẻ BHYT giấy, VssID hoặc CCCD gắn chip tại quầy lễ tân để xác minh. Thẻ chưa xác minh sẽ chưa tự động trừ tiền BHYT trên hóa đơn.
                          </div>
                        )}
                        <div className="mt-5 rounded-xl border border-blue-100 bg-white/80 p-4">
                          <p className="text-sm text-gray-500">Mức hưởng theo nhóm đối tượng</p>
                          <p className="mt-1 text-3xl font-bold text-blue-700">{data.insuranceInfo.coveragePercent === null ? 'Chưa xác định' : `${data.insuranceInfo.coveragePercent}%`}</p>
                          <p className="mt-2 text-sm text-gray-600">{data.insuranceInfo.groupLabel || 'Cập nhật nhóm đối tượng trên hồ sơ thẻ BHYT.'}</p>
                        </div>
                      </div>
                      <dl className="divide-y divide-gray-100 text-sm">
                        {[
                          ['Họ và tên', data.patientInfo.name],
                          ['Ngày sinh', formatDate(data.patientInfo.dob)],
                          ['Giới tính', data.patientInfo.gender],
                          ['Địa chỉ', data.patientInfo.address],
                          ['Nơi đăng ký KCB ban đầu', data.insuranceInfo.registrationPlace],
                          ['Nhóm đối tượng', data.insuranceInfo.groupLabel],
                          ['Mức hưởng theo nhóm', data.insuranceInfo.coveragePercent === null ? 'Chưa xác định' : `${data.insuranceInfo.coveragePercent}%`],
                        ].map(([label, value]) => (
                          <div key={label} className="grid gap-2 py-3 sm:grid-cols-2"><dt className="text-gray-500">{label}</dt><dd className="break-words font-semibold text-gray-900">{value || 'Chưa cập nhật'}</dd></div>
                        ))}
                      </dl>
                    </div>
                  ) : (
                    <div className="py-8 text-center">
                      <ShieldCheck size={40} className="mx-auto mb-4 text-blue-500" />
                      <h2 className="text-lg font-bold text-gray-900">Chưa khai báo thẻ bảo hiểm y tế</h2>
                      <p className="mt-2 text-sm text-gray-500">Thêm mã thẻ và nơi đăng ký khám chữa bệnh để cập nhật hồ sơ của bạn.</p>
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-blue-100 bg-blue-50/50 p-5 sm:p-6">
                  <h2 className="font-bold text-gray-900">Mức hưởng BHYT theo nhóm đối tượng</h2>
                  <p className="mt-2 text-sm text-gray-600">Từ 01/01/2026, hộ cận nghèo và người từ đủ 75 tuổi hưởng trợ cấp hưu trí xã hội có mức hưởng 100% trong phạm vi quyền lợi BHYT.</p>
                  <details className="mt-4 text-sm">
                    <summary className="cursor-pointer font-semibold text-blue-700">Xem các nhóm đối tượng phổ biến</summary>
                    <div className="mt-4 grid gap-4 lg:grid-cols-3">
                      {[100, 95, 80].map(percent => (
                        <div key={percent} className="rounded-xl border border-blue-100 bg-white p-4">
                          <h3 className="text-2xl font-bold text-blue-700">{percent}%</h3>
                          <ul className="mt-3 list-disc space-y-2 pl-4 text-gray-600">
                            {INSURANCE_PARTICIPANT_GROUPS.filter(group => getInsuranceBenefit(group.code, data.policyDate)?.coveragePercent === percent).map(group => <li key={group.code}>{group.label}</li>)}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </details>
                  <p className="mt-4 text-sm text-gray-600">Mức hưởng theo nhóm áp dụng cho chi phí thuộc phạm vi BHYT và điều kiện khám chữa bệnh theo quy định. Số tiền giảm trừ của từng lượt khám được ghi nhận trên hóa đơn.</p>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                    {INSURANCE_BENEFIT_SOURCES.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">{source.title}</a>)}
                  </div>
                </section>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <h2 className="text-lg font-bold text-gray-900">Tổng quan sử dụng</h2>
                  <label className="flex items-center gap-3 text-sm font-semibold text-gray-700">
                    Năm khám
                    <select aria-label="Năm khám" value={data.overview.year} disabled={isLoading || isSaving} onChange={event => loadData(Number(event.target.value))} className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 outline-none focus:ring-2 focus:ring-blue-100 disabled:opacity-50">
                      {data.years.map(year => <option key={year} value={year}>{year}</option>)}
                    </select>
                  </label>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  {[
                    ['Tổng chi phí', data.overview.totalCost, 'text-gray-900'],
                    ['BHYT giảm trừ', data.overview.insuranceDeduction, 'text-green-700'],
                    ['Bệnh nhân đã thanh toán', data.overview.patientPaid, 'text-blue-700'],
                  ].map(([label, value, color]) => (
                    <div key={label} className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
                      <p className="text-sm text-gray-500">{label}</p>
                      <p className={`mt-3 text-2xl font-bold ${color}`}>{currency.format(Number(value))}</p>
                    </div>
                  ))}
                </div>
                <p className="text-sm text-gray-500">Tổng hợp từ {data.overview.paidCount} hóa đơn đã thanh toán trong năm {data.overview.year}. Tỷ lệ giảm trừ BHYT trên các hóa đơn này là {data.overview.coverageRatio}%.</p>

                <section className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
                    <h2 className="font-bold text-gray-900">Lịch sử sử dụng BHYT</h2>
                    <button disabled={isLoading || !data.usageHistory.length} onClick={exportHistory} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 px-4 py-2 text-sm font-bold text-blue-600 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"><Download size={16} />Xuất lịch sử CSV</button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="whitespace-nowrap bg-gray-50 text-xs text-gray-500">
                        <tr>{['Ngày khám / Hóa đơn', 'Phòng khám / Bác sĩ', 'Dịch vụ', 'Tổng chi phí', 'BHYT giảm trừ', 'Phần bệnh nhân', 'Trạng thái'].map(label => <th key={label} className="px-5 py-4 font-semibold">{label}</th>)}</tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {visibleHistory?.map(item => (
                          <tr key={item.id} className="hover:bg-gray-50">
                            <td className="whitespace-nowrap px-5 py-4"><p>{formatDate(item.date)}</p><Link href={`/patient/payments/invoices/details?id=${encodeURIComponent(item.invoiceCode)}`} className="mt-1 inline-block text-xs font-semibold text-blue-600 hover:underline">{item.invoiceCode}</Link></td>
                            <td className="min-w-40 px-5 py-4"><p className="font-medium text-gray-900">{item.clinic}</p><p className="mt-1 text-xs text-gray-500">{item.doctor}</p></td>
                            <td className="min-w-48 max-w-80 px-5 py-4 text-gray-600">{item.service}</td>
                            <td className="whitespace-nowrap px-5 py-4 font-semibold">{currency.format(item.totalCost)}</td>
                            <td className="whitespace-nowrap px-5 py-4 font-semibold text-green-700">{currency.format(item.insuranceDeduction)}</td>
                            <td className="whitespace-nowrap px-5 py-4 font-semibold text-blue-700">{currency.format(item.patientAmount)}</td>
                            <td className="whitespace-nowrap px-5 py-4"><span className={`rounded-lg px-3 py-1 text-xs font-bold ${statusClasses[item.statusKind]}`}>{item.status}</span></td>
                          </tr>
                        ))}
                        {!data.usageHistory.length && <tr><td colSpan={7} className="px-5 py-12 text-center text-gray-500">Chưa có hóa đơn ghi nhận giảm trừ BHYT trong năm {data.overview.year}.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  {data.usageHistory.length > 5 && <div className="border-t border-gray-100 p-4 text-center"><button onClick={() => setShowAll(!showAll)} className="text-sm font-bold text-blue-600 hover:underline">{showAll ? 'Thu gọn' : `Xem tất cả ${data.usageHistory.length} hóa đơn`}</button></div>}
                </section>
                <p className="pb-4 text-xs text-gray-500">Thông tin thẻ do bệnh nhân khai báo. Các khoản giảm trừ được ghi nhận trên hóa đơn của cơ sở khám chữa bệnh.</p>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
