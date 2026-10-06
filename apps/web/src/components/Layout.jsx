import SiteHeader from './SiteHeader'
import SiteFooter from './SiteFooter'

// `bare` is for full-width pages such as the homepage: no title, no width limit, big footer.
// `wide` is the same full-width main with the compact footer kept — for a page that builds its own
// container because part of it has to span the viewport, which the live results bar does.
export default function Layout({ title, children, bare = false, wide = false }) {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">Skip to content</a>
      <SiteHeader />
      {bare || wide ? (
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
