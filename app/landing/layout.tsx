import React from 'react';
import ReceptionistChatWidget from './components/ReceptionistChatWidget';

export const dynamic = 'force-dynamic';

export default function LandingLayout({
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
