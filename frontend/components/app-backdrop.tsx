"use client";

import { motion, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";

const routes = [
  "M-80 170 C 170 40, 330 310, 610 150 S 1030 30, 1370 210",
  "M-120 430 C 160 260, 390 540, 670 350 S 1110 220, 1460 460",
  "M80 720 C 300 510, 520 760, 790 570 S 1140 430, 1420 650",
];

export function AppBackdrop() {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();

  if (pathname === "/login") return null;

  return (
    <div
      className="pointer-events-none fixed inset-y-0 left-[17rem] right-0 -z-10 overflow-hidden max-[900px]:left-[4.75rem] max-[600px]:left-0 max-[600px]:top-16"
      aria-hidden="true"
    >
      <div className="absolute inset-0 bg-[linear-gradient(135deg,#f7faff_0%,#eef5ff_46%,#f7f9ff_100%)]" />
      <div className="absolute inset-0 opacity-[0.32] [background-image:radial-gradient(#7aa7ff_0.7px,transparent_0.7px)] [background-size:22px_22px]" />

      <motion.div
        className="absolute -left-24 top-10 size-[30rem] rounded-full bg-cyan-300/25 blur-[90px]"
        animate={
          reduceMotion
            ? undefined
            : {
                x: [0, 90, 25, 0],
                y: [0, 35, 105, 0],
                scale: [1, 1.12, 0.96, 1],
              }
        }
        transition={{ duration: 22, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="absolute -right-36 top-4 size-[34rem] rounded-full bg-blue-400/20 blur-[105px]"
        animate={
          reduceMotion
            ? undefined
            : {
                x: [0, -95, -30, 0],
                y: [0, 100, 45, 0],
                scale: [1, 0.92, 1.14, 1],
              }
        }
        transition={{
          duration: 26,
          repeat: Infinity,
          ease: "easeInOut",
          delay: -7,
        }}
      />
      <motion.div
        className="absolute bottom-[-13rem] left-[34%] size-[30rem] rounded-full bg-indigo-300/20 blur-[110px]"
        animate={
          reduceMotion
            ? undefined
            : { x: [-45, 65, -45], y: [0, -75, 0], scale: [1, 1.1, 1] }
        }
        transition={{
          duration: 24,
          repeat: Infinity,
          ease: "easeInOut",
          delay: -12,
        }}
      />

      <svg
        className="absolute inset-0 h-full w-full opacity-55"
        viewBox="0 0 1400 820"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="mailpilot-flow" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
            <stop offset=".32" stopColor="#38bdf8" stopOpacity=".6" />
            <stop offset=".68" stopColor="#2563eb" stopOpacity=".55" />
            <stop offset="1" stopColor="#6366f1" stopOpacity="0" />
          </linearGradient>
          <filter
            id="mailpilot-glow"
            x="-30%"
            y="-30%"
            width="160%"
            height="160%"
          >
            <feGaussianBlur stdDeviation="5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {routes.map((path, index) => (
          <g key={path}>
            <path
              d={path}
              fill="none"
              stroke="#60a5fa"
              strokeOpacity=".12"
              strokeWidth="1.2"
            />
            <motion.path
              d={path}
              fill="none"
              stroke="url(#mailpilot-flow)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="12 54"
              filter="url(#mailpilot-glow)"
              initial={{ strokeDashoffset: 0 }}
              animate={
                reduceMotion ? undefined : { strokeDashoffset: [0, -264] }
              }
              transition={{
                duration: 8 + index * 2,
                repeat: Infinity,
                ease: "linear",
              }}
            />
          </g>
        ))}

        {[
          [205, 139],
          [528, 188],
          [870, 115],
          [1135, 246],
          [333, 423],
          [724, 333],
          [1040, 364],
          [512, 652],
          [916, 528],
          [1210, 604],
        ].map(([cx, cy], index) => (
          <g key={`${cx}-${cy}`}>
            <circle cx={cx} cy={cy} r="7" fill="#fff" fillOpacity=".9" />
            <motion.circle
              cx={cx}
              cy={cy}
              r="4"
              fill={index % 3 === 0 ? "#06b6d4" : "#2563eb"}
              animate={
                reduceMotion ? undefined : { opacity: [0.85, 0.2, 0.85] }
              }
              transition={{
                duration: 3.2 + (index % 4) * 0.55,
                repeat: Infinity,
                ease: "easeInOut",
                delay: index * -0.4,
              }}
            />
          </g>
        ))}
      </svg>

      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#f5f7fb] to-transparent" />
    </div>
  );
}
