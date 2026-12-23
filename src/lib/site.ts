/**
 * Single source of truth for identity, navigation and contact details.
 * Everything here is factual; nothing is inferred or estimated.
 */
export const site = {
  url: "https://ajayautade.com",
  name: "Ajay Autade",
  role: "Cloud & DevOps Engineer",
  tagline: "Building reliable cloud infrastructure. Automating everything in between.",
  description:
    "Ajay Autade is a Cloud & DevOps Engineer in India. He helps teams deploy on AWS, containerise with Docker and Kubernetes, automate infrastructure with Terraform, and build CI/CD pipelines.",
  location: "Chhatrapati Sambhajinagar, Maharashtra, India",
  locality: "Chhatrapati Sambhajinagar",
  region: "Maharashtra",
  country: "IN",
  email: "contact@ajayautade.com",
  /** Name payments and invoices are made out to. An individual, not a registered company. */
  legalName: "Ajay Autade",
  phone: "+91 95450 34120",
  phoneHref: "tel:+919545034120",
  /**
   * TODO before applying to a payment gateway: fill in the street address and PIN code.
   * Reviewers look for a full postal address on the Contact page. Empty values are simply not rendered.
   */
  street: "",
  postalCode: "",
  /**
   * Payment Links for the paid 60-minute session, one per processor in legal.paymentProcessors.
   * - stripe: Stripe Dashboard → Payment Links, priced in USD to match pricing.ts (international cards).
   * - razorpay: Razorpay Dashboard → Payment Links, in INR (UPI and Indian cards).
   * Each button appears on the Pricing page once its link is set. With both empty the page
   * sends people to the contact form instead.
   */
  paidSessionPaymentLinks: { stripe: "", razorpay: "" },
  /**
   * Public status page from an uptime monitor (Better Stack, UptimeRobot, …).
   * Leave empty until the monitor exists: the footer link only appears once this is set.
   */
  statusPageUrl: "",
  github: "https://github.com/ajayautade",
  linkedin: "https://www.linkedin.com/in/ajayautadepatil",
  education: "B.Tech in Computer Science and Engineering",
  /** WhatsApp chat for the phone number above (confirmed by the owner to be on WhatsApp). */
  whatsappHref: `https://wa.me/919545034120?text=${encodeURIComponent("Hi Ajay, I found your website and would like to talk about ")}`,
  /** How soon contact-form messages get an answer. A public promise: keep it true. Booking and policy emails use legal.replyWorkingDays. */
  replyTime: "one working day",
  /**
   * One line about current capacity, e.g. "Taking on one new project from January".
   * Shown beside the booking buttons. Must be true when published; empty hides it.
   */
  availability: "",
  /**
   * A live scheduling page (Cal.com, Calendly, or a Google Calendar appointment page).
   * When set, every "Book a call" button opens it in a new tab instead of the request form,
   * so people pick a real free slot and get an instant confirmation. Empty keeps the request form.
   */
  bookingUrl: "",
  /**
   * Buttondown username for the email newsletter (buttondown.com/<username>).
   * Empty hides every sign-up form. Setting it also turns on the newsletter paragraph in the privacy policy.
   */
  newsletterUsername: "",
  /**
   * A short intro video, self-hosted in /public so no third-party player or tracking loads.
   * src: e.g. "/intro.mp4" (H.264, under ~15 MB). poster: a still image, e.g. "/intro-poster.jpg".
   * captions: a WebVTT file, e.g. "/intro.vtt" (strongly recommended). Empty src hides the video.
   */
  introVideo: { src: "", poster: "", captions: "" },
  /**
   * Working hours in India Standard Time, e.g. { days: "Monday to Friday", start: "10:00", end: "19:00" }.
   * The contact page converts them into US, UK and European time for visitors (daylight saving included).
   * Leave start empty to hide it.
   */
  workingHours: { days: "", start: "", end: "" },
  /**
   * Umami Cloud analytics (cookieless). Vercel Analytics records page views on every plan but custom
   * events (bookings, WhatsApp clicks, shares…) only on paid plans; Umami's free plan records both.
   * Paste the Website ID from Umami → Settings → Websites to switch it on. Empty keeps Vercel only.
   */
  umamiWebsiteId: "",
  /** Profiles on freelance platforms, e.g. { label: "Contra", href: "https://contra.com/…" }. Shown in the footer and on Contact. */
  profiles: [] as { label: string; href: string }[],
  /** Web3Forms public access key. It is designed to be exposed in the browser. */
  formAccessKey: "da2a32de-3577-47d5-aeda-d5322f125776",
} as const;

export const mainNav = [
  { label: "Services", href: "/services" },
  { label: "Pricing", href: "/pricing" },
  { label: "Tools", href: "/tools" },
  { label: "Projects", href: "/projects" },
  { label: "Blog", href: "/blog" },
  { label: "About", href: "/about" },
  { label: "Hire me", href: "/hire" },
] as const;

export const footerNav = [
  {
    title: "Work",
    links: [
      { label: "Services", href: "/services" },
      { label: "Pricing", href: "/pricing" },
      { label: "Rough price", href: "/estimate" },
      { label: "Projects", href: "/projects" },
      { label: "Blog", href: "/blog" },
      { label: "Free tools", href: "/tools" },
    ],
  },
  {
    title: "Hire me",
    links: [
      { label: "Project or role", href: "/hire" },
      { label: "DevOps engineer", href: "/hire/devops-engineer" },
      { label: "Cloud engineer", href: "/hire/cloud-engineer" },
      { label: "Platform engineer", href: "/hire/platform-engineer" },
      { label: "DevOps engineer in India", href: "/hire/devops-engineer-india" },
      { label: "About me", href: "/about" },
      { label: "Contact", href: "/contact" },
    ],
  },
] as const;

/** Policy links shown in the footer of every page. */
export const legalNav = [
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Terms & Conditions", href: "/terms" },
  { label: "Cancellation & Refund Policy", href: "/refund-policy" },
  { label: "Shipping & Delivery Policy", href: "/shipping-policy" },
] as const;

/** Postal address as display lines. The street and PIN appear once they are filled in above. */
export const addressLines = (): string[] =>
  [
    site.street,
    [site.locality, site.postalCode].filter(Boolean).join(" "),
    `${site.region}, India`,
  ].filter(Boolean);

export const absoluteUrl = (path = "/") =>
  `${site.url}${path === "/" ? "" : path}`;
