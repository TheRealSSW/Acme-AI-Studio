// DevFlow Studio — Interactive 8-step Spotlight Tutorial with Animated Stick-Figure Guide

import { uiIcon } from "../icons.js";
import { esc } from "../state.js";

const TOUR_STEPS = [
  {
    selector: '[data-tour="workspace"]',
    title: "Welcome to Acme AI Studio!",
    body: "Hey there! I'll show you around your encrypted developer hub. Click here anytime to switch workspaces or rename your studio & team.",
    pose: "wave",
    tab: "keys",
    prefer: "right",
  },
  {
    selector: '[data-tour="add-resource"]',
    title: "Add Any Resource in One Click",
    body: "Everything starts clean so you only store what you really use. Hit '+ Add Resource' (or its dropdown) to add API keys, databases, folders, cloud buckets, or import a .env file.",
    pose: "point-left",
    tab: "keys",
    prefer: "right",
  },
  {
    selector: '[data-tour="tabbar"]',
    title: "Five Organized Windows",
    body: "Switch smoothly between Projects & Storage, API Key Manager, Databases (with live SQL Studio), AI Hub & Agents (local agents, Claude, compare mode & tokens), and AI Workflows.",
    pose: "point-up",
    tab: "keys",
    prefer: "bottom",
  },
  {
    selector: '[data-tour="kpis"]',
    title: "Live Workspace Overview",
    body: "These summary cards update in real time as you add active or expired keys, connected databases, local project folders, and cloud storage mounts.",
    pose: "point-up",
    tab: "keys",
    prefer: "bottom",
  },
  {
    selector: '[data-tour="add-key-btn"]',
    title: "Add & Protect Your API Keys",
    body: "Click here to store OpenAI, Claude, Stripe, AWS, GitHub, or custom keys. Every secret is encrypted locally on disk, masked by default, and testable in one click.",
    pose: "point-up",
    tab: "keys",
    prefer: "bottom",
  },
  {
    selector: '[data-tour="inspector"]',
    title: "Quick Actions & Inspector",
    body: "Use these 4 tiles to add resources fast, monitor healthy database latency below, and inspect whichever DBs, API keys, and cloud buckets are linked to your active project.",
    pose: "point-right",
    tab: "keys",
    prefer: "left",
  },
  {
    selector: '[data-tour="cmd-search"]',
    title: "Instant Command Palette (⌘K)",
    body: "Press Ctrl+K (or ⌘K on Mac) anytime to jump straight to any API key, database, project folder, or quick action without touching your mouse.",
    pose: "point-up",
    tab: "keys",
    prefer: "bottom",
  },
  {
    selector: '[data-tour="settings-nav"]',
    title: "Customize Everything in Settings",
    body: "Open Settings to change accent colors, dark themes, UI density, font size, workspace branding, update popups, or replay this tour whenever you want. Have fun building!",
    pose: "celebrate",
    tab: "keys",
    prefer: "right",
  },
];

let active = false;
let currentStep = 0;
let firstRender = true;
let callbacks = {};
let boundResize = null;
let boundKeydown = null;

function stickmanSvg(pose = "wave") {
  // Clean expressive animated SVG stick figure with blinking eyes, smile, and pose-specific arm animations
  return `
    <div class="tour-stickman pose-${esc(pose)}" aria-hidden="true">
      <svg width="78" height="98" viewBox="0 0 78 98" fill="none">
        <!-- Soft indigo glow pedestal -->
        <ellipse cx="39" cy="91" rx="18" ry="4" fill="var(--indigo)" opacity="0.28"/>

        <!-- Body group (floating bounce) -->
        <g class="sm-body">
          <!-- Legs -->
          <path class="sm-leg-l" d="M39 62 L29 88" stroke="#eef2fb" stroke-width="3.2" stroke-linecap="round"/>
          <path class="sm-leg-r" d="M39 62 L49 88" stroke="#eef2fb" stroke-width="3.2" stroke-linecap="round"/>
          <!-- Shoes -->
          <path d="M29 88 L22 89" stroke="var(--indigo)" stroke-width="3.6" stroke-linecap="round"/>
          <path d="M49 88 L56 89" stroke="var(--indigo)" stroke-width="3.6" stroke-linecap="round"/>

          <!-- Torso -->
          <path d="M39 36 L39 62" stroke="#eef2fb" stroke-width="3.4" stroke-linecap="round"/>
          <!-- Mini badge tie/accent -->
          <path d="M39 41 L36.5 50 L39 53 L41.5 50 Z" fill="var(--indigo)"/>

          <!-- Left Arm -->
          <g class="sm-arm-l">
            <path d="M39 41 L21 48 L15 34" stroke="#eef2fb" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="15" cy="34" r="3" fill="var(--indigo)"/>
          </g>

          <!-- Right Arm -->
          <g class="sm-arm-r">
            <path d="M39 41 L57 47 L65 34" stroke="#eef2fb" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="65" cy="34" r="3" fill="var(--indigo)"/>
          </g>

          <!-- Head -->
          <circle cx="39" cy="22" r="13.5" fill="#181f30" stroke="#eef2fb" stroke-width="3"/>
          <!-- Eyes (blinking) -->
          <g class="sm-eyes">
            <circle cx="34.5" cy="20.5" r="1.9" fill="#ffffff"/>
            <circle cx="43.5" cy="20.5" r="1.9" fill="#ffffff"/>
          </g>
          <!-- Cheerful smile -->
          <path d="M34.2 26.2 Q39 30.2 43.8 26.2" stroke="#46e08f" stroke-width="2" stroke-linecap="round" fill="none"/>
          <!-- Little antenna hat sparkle -->
          <path d="M39 8.5 L39 4" stroke="var(--indigo)" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="39" cy="3.2" r="2.2" fill="#46e08f"/>
        </g>
      </svg>
    </div>
  `;
}

function getRoot() {
  return document.getElementById("tour-root");
}

function positionBubble(targetRect, prefer) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = 408; // stickman (78) + gap (10) + bubble (320)
  const cardH = 198;
  const pad = 18;
  const margin = 16;

  let left = 0;
  let top = 0;

  if (prefer === "right" && targetRect.right + pad + cardW < vw - margin) {
    left = targetRect.right + pad;
    top = targetRect.top - 10;
  } else if (prefer === "left" && targetRect.left - pad - cardW > margin) {
    left = targetRect.left - pad - cardW;
    top = targetRect.top + 10;
  } else if (prefer === "bottom" && targetRect.bottom + pad + cardH < vh - margin) {
    left = targetRect.left + targetRect.width / 2 - cardW / 2;
    top = targetRect.bottom + pad;
  } else if (targetRect.top - pad - cardH > margin) {
    left = targetRect.left + targetRect.width / 2 - cardW / 2;
    top = targetRect.top - pad - cardH;
  } else if (targetRect.bottom + pad + cardH < vh - margin) {
    left = targetRect.left + targetRect.width / 2 - cardW / 2;
    top = targetRect.bottom + pad;
  } else {
    left = vw / 2 - cardW / 2;
    top = vh / 2 - cardH / 2;
  }

  left = Math.max(margin, Math.min(left, vw - cardW - margin));
  top = Math.max(margin, Math.min(top, vh - cardH - margin));
  return { left, top };
}

function renderStep() {
  const root = getRoot();
  if (!root || !active) return;

  const step = TOUR_STEPS[currentStep];
  if (!step) {
    complete();
    return;
  }

  if (callbacks.ensureTab && step.tab) {
    callbacks.ensureTab(step.tab);
  }

  const targetEl = document.querySelector(step.selector);
  if (!targetEl) {
    // Skip missing elements (e.g. if inspector is hidden)
    if (currentStep < TOUR_STEPS.length - 1) {
      currentStep += 1;
      renderStep();
    } else {
      complete();
    }
    return;
  }

  const r = targetEl.getBoundingClientRect();
  const sPad = 6;
  const spotStyle = {
    left: Math.max(4, r.left - sPad),
    top: Math.max(4, r.top - sPad),
    width: Math.min(window.innerWidth - 8, r.width + sPad * 2),
    height: Math.min(window.innerHeight - 8, r.height + sPad * 2),
  };
  spotStyle.right = spotStyle.left + spotStyle.width;
  spotStyle.bottom = spotStyle.top + spotStyle.height;

  const bubblePos = positionBubble(spotStyle, step.prefer);
  const isFirst = currentStep === 0;
  const isLast = currentStep === TOUR_STEPS.length - 1;
  const stickmanOnRight = step.prefer === "left";

  const bubbleHtml = `
    <div class="tour-bubble">
      <div class="tour-bubble-top">
        <span class="tour-step-badge">Step ${currentStep + 1} of ${TOUR_STEPS.length}</span>
        <button class="tour-skip-btn" id="tour-skip-btn" title="Skip tutorial">Skip tour ${uiIcon("x", 12)}</button>
      </div>
      <div class="tour-title">${esc(step.title)}</div>
      <div class="tour-body">${esc(step.body)}</div>
      <div class="tour-footer">
        <div class="tour-dots">
          ${TOUR_STEPS.map((_, idx) => `<span class="tour-dot ${idx === currentStep ? "active" : idx < currentStep ? "done" : ""}"></span>`).join("")}
        </div>
        <div class="tour-nav-btns">
          ${isFirst ? "" : `<button class="btn btn-secondary btn-sm" id="tour-back-btn">Back</button>`}
          <button class="btn btn-primary btn-sm" id="tour-next-btn">${isLast ? "Start Using Acme AI Studio" : "Next →"}</button>
        </div>
      </div>
    </div>
  `;

  const spotNoAnim = firstRender ? "no-anim" : "";
  firstRender = false;

  root.innerHTML = `
    <div class="tour-layer">
      <!-- Transparent shield blocking background clicks outside the spotlight hole -->
      <div class="tour-click-shield"></div>

      <!-- Darkened backdrop cutout ring surrounding ONLY the active target -->
      <div
        class="tour-spotlight ${spotNoAnim}"
        id="tour-spotlight-hit"
        style="left:${spotStyle.left}px;top:${spotStyle.top}px;width:${spotStyle.width}px;height:${spotStyle.height}px"
        title="Click highlighted area or Next to continue"
      ></div>

      <!-- Animated stick figure + speech box -->
      <div class="tour-card-wrap ${spotNoAnim} ${stickmanOnRight ? "reverse" : ""}" style="left:${bubblePos.left}px;top:${bubblePos.top}px">
        ${stickmanSvg(step.pose)}
        ${bubbleHtml}
      </div>
    </div>
  `;

  document.getElementById("tour-skip-btn")?.addEventListener("click", complete);
  document.getElementById("tour-back-btn")?.addEventListener("click", () => {
    if (currentStep > 0) {
      currentStep -= 1;
      renderStep();
    }
  });
  document.getElementById("tour-next-btn")?.addEventListener("click", advance);
  document.getElementById("tour-spotlight-hit")?.addEventListener("click", advance);
}

function advance() {
  if (currentStep < TOUR_STEPS.length - 1) {
    currentStep += 1;
    renderStep();
  } else {
    complete();
  }
}

function complete() {
  stopTutorial();
  if (callbacks.onComplete) callbacks.onComplete();
}

export function startTutorial(opts = {}) {
  window.acmeDesktop?.embedHide();
  callbacks = opts;
  currentStep = 0;
  firstRender = true;
  active = true;
  if (opts.ensureTab) opts.ensureTab("keys");

  boundResize = () => {
    if (active) renderStep();
  };
  boundKeydown = (e) => {
    if (!active) return;
    if (e.key === "Escape") complete();
    else if (e.key === "ArrowRight" || e.key === "Enter") {
      e.preventDefault();
      advance();
    } else if (e.key === "ArrowLeft" && currentStep > 0) {
      currentStep -= 1;
      renderStep();
    }
  };
  window.addEventListener("resize", boundResize);
  document.addEventListener("keydown", boundKeydown);

  requestAnimationFrame(() => renderStep());
}

export function stopTutorial() {
  active = false;
  const root = getRoot();
  if (root) root.innerHTML = "";
  if (boundResize) window.removeEventListener("resize", boundResize);
  if (boundKeydown) document.removeEventListener("keydown", boundKeydown);
  boundResize = null;
  boundKeydown = null;
  document.dispatchEvent(new CustomEvent("acme:modal-closed"));
}

export function isTutorialActive() {
  return active;
}
