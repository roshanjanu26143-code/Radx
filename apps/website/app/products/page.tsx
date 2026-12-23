import { ProductList } from '@/components/Products'
import { PageHead } from '@/components/ui'
import { getSite, pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('products', '/products', 'Products | RADX', { fallbackDescription: 'Every product made by RADX, with its own page, downloads and version history.' })
export default async function Products() {
  const s = await getSite(); const c = s.pages.home?.content.products
  return <><PageHead title={c?.title || 'Our products'} lead={c?.body} /><div className="wrap section"><h2 className="sr">All products</h2><ProductList products={s.products} /></div></>
}
