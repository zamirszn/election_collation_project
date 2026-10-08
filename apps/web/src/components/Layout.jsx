import SiteHeader from './SiteHeader'
import SiteFooter from './SiteFooter'
export default function Layout({ title, children, bare=false, wide=false }) {
  return <div className="flex min-h-screen flex-col">
    <a href="#main" className="skip-link">Skip to content</a>
    <SiteHeader />
    {(bare||wide) ? <main id="main" className="flex-1">{children}</main> :
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {title && <div className="mb-6"><h1 className="text-3xl font-bold">{title}</h1></div>}
        {children}
      </main>}
    <SiteFooter full={bare}/>
  </div>
}
