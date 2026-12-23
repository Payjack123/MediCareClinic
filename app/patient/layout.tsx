import React from 'react';
import ReceptionistChatWidget from '@/app/landing/components/ReceptionistChatWidget';

export default function PatientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <ReceptionistChatWidget />
    </>
  );
}
