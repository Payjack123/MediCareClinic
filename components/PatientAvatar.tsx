interface PatientAvatarProps {
  fullName?: string | null;
  size?: 'xs' | 'base' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const sizes = {
  xs: 'h-8 w-8 text-xs',
  base: 'h-10 w-10 text-sm',
  sm: 'h-12 w-12 text-lg',
  md: 'h-20 w-20 text-3xl',
  lg: 'h-24 w-24 text-3xl',
  xl: 'h-32 w-32 text-4xl',
};

export default function PatientAvatar({ fullName, size = 'sm', className = '' }: PatientAvatarProps) {
  const name = fullName?.normalize('NFC').trim() || 'Bệnh nhân';
  const words = name.split(/\s+/);
  const first = Array.from(words[0])[0];
  const last = words.at(-1)!;
  const number = words.length > 1 ? last.match(/\d+$/)?.[0] : undefined;
  const suffix = number ?? (words.length > 1 ? Array.from(last)[0] : '');
  const initials = `${first}${suffix}`.toLocaleUpperCase('vi-VN');

  return (
    <span
      role="img"
      aria-label={`Ảnh đại diện của ${name}`}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white bg-[#2563EB] font-medium leading-none text-white shadow-sm ${sizes[size]} ${className}`}
    >
      {initials}
    </span>
  );
}
