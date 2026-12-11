import { useSelector } from 'react-redux';
import { Info } from 'lucide-react';

const DemoBanner = () => {
  const { user } = useSelector((state) => state.auth);
  if (!user?.company?.isDemo) return null;

  return (
    <div className="flex items-center gap-2 bg-accent/40 border-b border-accent px-4 lg:px-8 py-2 text-sm text-dark">
      <Info size={16} className="shrink-0" />
      <span>
        You are in the demo: made-up people that reset every day. Passwords and emails are switched off.
      </span>
    </div>
  );
};

export default DemoBanner;