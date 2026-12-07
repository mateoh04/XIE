import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { helpTopics, searchHelp } from './topics'

export function HelpPage({ base }: { base: string }) {
  const { topicId } = useParams()
  const { search } = useLocation()
  const [query, setQuery] = useState('')
  const topic = helpTopics.find(item => item.id === topicId)
  const results = searchHelp(query)
  return <>
    {topicId && <Link to={base + search}>Volver a Ayuda</Link>}
    <h1>{topicId ? topic?.title ?? 'Tema de ayuda no encontrado' : 'Ayuda'}</h1>
    {topic ? <section className="card help-topic">
      {topic.sections.map(([title, text]) => <section key={title}><h2>{title}</h2><p>{text}</p></section>)}
    </section> : topicId ? <p>Consulta los temas disponibles en Ayuda.</p> : <section className="card">
      <label>Buscar en Ayuda<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <p role="status">{results.length} {results.length === 1 ? 'tema' : 'temas'}</p>
      {results.length ? <ul className="record-list">
        {results.map(item => <li key={item.id}><Link to={base + '/' + item.id + search}>
          <div><strong>{item.title}</strong><span>{item.summary}</span></div>
        </Link></li>)}
      </ul> : <p>No hay temas que coincidan con la búsqueda.</p>}
    </section>}
  </>
}
