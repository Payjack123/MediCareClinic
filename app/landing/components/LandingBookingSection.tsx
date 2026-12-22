import Link from 'next/link';

export default function LandingBookingSection({ bookingLink }: { bookingLink: string }) {
  return (
    <section id="dat-lich" className="bg-gradient-to-b from-white via-blue-50/40 to-slate-50 py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-12 max-w-3xl text-center">
          <h2 className="text-3xl font-extrabold text-gray-900 md:text-4xl">Chủ động hẹn khám với <span className="text-blue-600">bác sĩ chuyên khoa</span></h2>
          <p className="mt-3 text-gray-600">Chọn cơ sở, bác sĩ chuyên khoa và khung giờ khám còn trống ngay trên trang đặt lịch.</p>
          <Link href={bookingLink} className="mt-6 inline-flex rounded-xl bg-blue-600 px-6 py-3 font-bold text-white hover:bg-blue-700">
            Đặt lịch khám
          </Link>
        </div>
      </div>
    </section>
  );
}
