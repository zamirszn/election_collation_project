import SiteHeader from './SiteHeader'
import SiteFooter from './SiteFooter'

// `bare` is for full-width pages such as the homepage: no title, no width limit, big footer.
export default function Layout({ title, children, bare = false }) {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">Skip to content</a>
      <SiteHeader />
      {bare ? (
        <main id="main" className="flex-1">{children}</main>
      ) : (
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
          {title && <h1 className="mb-4 text-2xl font-bold">{title}</h1>}
          {children}
        </main>
      )}
      <SiteFooter full={bare} />
    </div>
  )
}
