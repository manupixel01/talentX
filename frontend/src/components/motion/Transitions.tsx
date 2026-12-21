import React from 'react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'framer-motion';
import { useLocation } from 'react-router-dom';

export const motionPresets: Record<'page' | 'dialog' | 'reveal' | 'stagger', Variants> = {
  page: {
    hidden: { opacity: 0, y: 8 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } },
    exit: { opacity: 0, y: -4, transition: { duration: 0.12 } },
  },
  dialog: {
    hidden: { opacity: 0, y: 12, scale: 0.98 },
    visible: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } },
    exit: { opacity: 0, y: 6, scale: 0.99, transition: { duration: 0.12 } },
  },
  reveal: {
    hidden: { opacity: 0, y: 10 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } },
  },
  stagger: { visible: { transition: { staggerChildren: 0.045 } } },
};

export function PageTransition({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div key={pathname} className="tx-page" variants={motionPresets.page}
        initial={reduced ? false : 'hidden'} animate="visible" exit={reduced ? undefined : 'exit'}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.div className={className} variants={motionPresets.reveal}
      initial={reduced ? false : 'hidden'} whileInView="visible" viewport={{ once: true, amount: 0.1 }}>
      {children}
    </motion.div>
  );
}

export function StaggerGroup({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.div className={className} variants={motionPresets.stagger}
      initial={reduced ? false : 'hidden'} whileInView="visible" viewport={{ once: true, amount: 0.1 }}>
      {React.Children.map(children, (child) => (
        <motion.div className="tx-stagger-item min-w-0" variants={motionPresets.reveal}>{child}</motion.div>
      ))}
    </motion.div>
  );
}
