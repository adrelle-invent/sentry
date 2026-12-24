import AppLogo from "@/components/AppLogo";

const columns = {
  Product: ["Features", "Pricing", "Integrations", "Changelog"],
  Resources: ["Documentation", "Tutorials", "Blog", "Support"],
  Company: ["About", "Careers", "Contact", "Partners"],
};
const legal = ["Privacy Policy", "Terms of Service"];

const linkStyle = "transition-colors hover:text-primary hover:underline underline-offset-4";
const icons = {
  X: <path d="M2 2h6.2l5.3 7.1L19.7 2H22l-7.4 8.5L22.7 22h-6.2l-5.8-7.9L3.8 22H1.5l8.1-9.3Zm3.3 1.7 12.1 16.6h2L7.3 3.7Z" fillRule="evenodd" />,
  Instagram: <>
    <g stroke="currentColor" strokeWidth="2.2" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="6" />
      <circle cx="12" cy="12" r="4.6" />
    </g>
    <circle cx="18" cy="6" r="1.3" />
  </>,
  LinkedIn: <path fillRule="evenodd" d="M3 1h18a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Zm1.6 8.2v10.4h3.2V9.2Zm1.6-5.3a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8ZM10 9.2v10.4h3.2v-5.2c0-1.5.3-2.7 2-2.7s1.7 1.5 1.7 2.8v5.1h3.2V14c0-2.9-.6-5-3.9-5a3.5 3.5 0 0 0-3.1 1.7V9.2Z" />,
  GitHub: <path d="M12 1a11.2 11.2 0 0 0-3.5 21.8c.6.1.8-.3.8-.6v-2.1c-3.1.7-3.8-1.3-3.8-1.3-.5-1.3-1.2-1.6-1.2-1.6-1-.7.1-.7.1-.7 1.1.1 1.7 1.2 1.7 1.2 1 1.7 2.6 1.2 3.2.9.1-.7.4-1.2.7-1.5-2.5-.3-5.1-1.2-5.1-5.5 0-1.2.4-2.2 1.1-3-.1-.3-.5-1.5.1-3 0 0 .9-.3 3.1 1a11 11 0 0 1 5.6 0c2.1-1.3 3.1-1 3.1-1 .6 1.5.2 2.7.1 3 .7.8 1.1 1.8 1.1 3 0 4.3-2.6 5.2-5.1 5.5.4.4.8 1.1.8 2.1v3c0 .3.2.7.8.6A11.2 11.2 0 0 0 12 1Z" />,
};

export default function Footer() {
  return (
    <footer className="border-t bg-card text-sm text-neutral-foreground">
      <div className="mx-auto max-w-7xl px-4 sm:px-8">
        <div className="grid gap-10 py-12 lg:grid-cols-2 lg:py-16">
          <div>
            <AppLogo />
            <p className="mt-5 max-w-sm leading-6">
              Engineered for reliability. Designed for scale. Built to evolve.
            </p>
            <ul className="mt-5 flex gap-4 text-foreground" aria-label="Social media">
              {Object.entries(icons).map(([name, icon]) => (
                <li key={name}>
                  <a href="#" aria-label={name} className="button button-icon group hover:text-primary!">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5 group-hover:shadow-[0_2px_currentColor]">
                      {icon}
                    </svg>
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-2 gap-7 min-[375px]:grid-cols-[1fr_auto_1fr] min-[375px]:gap-3 sm:grid-cols-3 sm:gap-8 lg:justify-self-end lg:gap-16">
            {Object.entries(columns).map(([heading, items]) => (
              <div key={heading}>
                <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
                <ul className="mt-4 space-y-3">
                  {items.map(item => (
                    <li key={item}><a href="#" className={linkStyle}>{item}</a></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col-reverse gap-5 border-t py-7 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} AD. Sentry. All rights reserved.</p>
          <ul className="flex flex-wrap gap-x-5 gap-y-3">
            {legal.map(item => (
              <li key={item}><a href="#" className={`${linkStyle} underline`}>{item}</a></li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
