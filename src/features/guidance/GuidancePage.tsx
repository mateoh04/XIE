import { useState } from 'react'
import { ArrowRight, BookOpen, CalendarPlus, ExternalLink, FolderOpen } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { useWorkspace, useWorkspacePath } from '../../app/WorkspaceContext'
import { useStatus } from '../../app/Status'
import { documentCategories } from '../../domain/documents'
import { diagnosticQuestions, findProcedure, guidance, searchGuidance, suggestGuidance,
  type DiagnosticAnswers, type Procedure } from './catalog'

const date = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone: 'UTC' })
const dateLabel = (value: string) => date.format(new Date(value + 'T00:00:00Z'))
const classification: Record<Procedure['classification'], string> = {
  recommended_practice: 'Práctica recomendada', institutional_procedure: 'Trámite institucional',
  conditional_obligation: 'Obligación condicionada', unverified: 'Orientación por confirmar',
}

export function GuidancePage() {
  const { id } = useParams()
  const path = useWorkspacePath()
  const procedure = findProcedure(id)
  return <>
    {id && <Link to={path('/orientacion')}>Volver a Orientación</Link>}
    <h1>{id ? procedure?.name ?? 'Guía no encontrada' : 'Orientación'}</h1>
    <p className="guidance-notice">Contenido orientativo de una demostración académica. Confirma su vigencia y aplicabilidad ante la entidad competente.</p>
    {procedure ? <ProcedureDetail key={procedure.id} procedure={procedure} /> :
      id ? <p>Consulta la biblioteca para encontrar las guías disponibles.</p> : <GuidanceLibrary />}
  </>
}

function GuideList({ items }: { items: Procedure[] }) {
  const path = useWorkspacePath()
  return <ul className="record-list">{items.map(item => <li key={item.id}>
    <Link to={path('/orientacion/' + item.id)}>
      <div><strong>{item.name}</strong><span>{documentCategories[item.xieIntegration.documentCategory]} · {classification[item.classification]}</span></div>
      <ArrowRight size={18} aria-hidden="true" />
    </Link>
  </li>)}</ul>
}

function GuidanceLibrary() {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [diagnostic, setDiagnostic] = useState(false)
  const results = searchGuidance(query, category)
  const featured = guidance.procedures.filter(item => item.priority === 'critical' || item.priority === 'high').slice(0, 3)
  return <>
    <button type="button" aria-expanded={diagnostic} className="button-secondary"
      onClick={() => setDiagnostic(!diagnostic)}>Diagnóstico orientativo</button>
    {diagnostic && <Diagnostic />}
    {!query.trim() && !category && featured.length > 0 && <section className="card">
      <h2>Guías destacadas</h2><GuideList items={featured} />
    </section>}
    <section className="card">
      <h2>Biblioteca de procedimientos</h2>
      <div className="fields">
        <label>Buscar guías<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>Categoría<select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">Todas</option>
          {Object.entries(documentCategories).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select></label>
      </div>
      <p role="status">{results.length} {results.length === 1 ? 'resultado' : 'resultados'}</p>
      {results.length ? <GuideList items={results} /> : <>
        <p>No hay guías con esta combinación de búsqueda y categoría.</p>
        <button type="button" className="button-secondary" onClick={() => { setQuery(''); setCategory('') }}>Limpiar filtros</button>
      </>}
    </section>
  </>
}

function Diagnostic() {
  const [answers, setAnswers] = useState<DiagnosticAnswers>({})
  const suggestions = suggestGuidance(answers)
  return <section className="card">
    <h2>Temas para consultar</h2>
    <p>Puedes omitir preguntas. Las respuestas solo sugieren guías y no determinan el régimen ni crean obligaciones.</p>
    <div className="fields">
      {diagnosticQuestions.map(question => <label key={question.id}>{question.label}
        <select value={answers[question.id] ?? ''} onChange={event => setAnswers(previous => ({
          ...previous, [question.id]: (event.target.value || undefined) as DiagnosticAnswers[typeof question.id],
        }))}>
          <option value="">Omitir</option><option value="yes">Sí</option><option value="no">No</option><option value="unknown">No sé</option>
        </select>
      </label>)}
    </div>
    <button type="button" className="button-secondary" onClick={() => setAnswers({})}>Reiniciar respuestas</button>
    {suggestions.length ? <GuideList items={suggestions} /> : <p>Selecciona una respuesta para consultar temas relacionados.</p>}
  </section>
}

function FieldList({ name, values }: { name: string; values: string[] }) {
  if (!values.length) return null
  return <section><h3>{name}</h3><ul>{values.map((value, index) => <li key={index}>{value}</li>)}</ul></section>
}

function External({ url, label }: { url: string; label: string }) {
  return <a className="guidance-external" href={url} target="_blank" rel="noopener noreferrer">
    {label} <ExternalLink size={15} aria-hidden="true" />
  </a>
}

function ProcedureDetail({ procedure }: { procedure: Procedure }) {
  const path = useWorkspacePath()
  const { scope } = useWorkspace()
  const { online } = useStatus()
  const [checkedSteps, setCheckedSteps] = useState<number[]>([])
  const category = procedure.xieIntegration.documentCategory
  return <>
    <section className="card">
      <p>{procedure.simpleExplanation}</p>
      <p><strong>Entidad competente</strong> · {procedure.competentEntity}</p>
      <p>{documentCategories[category]} · {classification[procedure.classification]}</p>
      <FieldList name="A quién puede aplicar" values={procedure.applicabilityConditions} />
      <FieldList name="Excepciones" values={procedure.exceptions} />
      <FieldList name="Requisitos" values={procedure.requirements} />
      <p><strong>Periodicidad informativa</strong> · {procedure.periodicity}</p>
      <FieldList name="Limitaciones" values={procedure.limitations} />
    </section>
    <section className="card">
      <h2>Pasos de preparación</h2>
      <p>La lista es temporal y sirve para organizar la preparación.</p>
      <p role="status">{checkedSteps.length} de {procedure.steps.length} pasos marcados</p>
      <ol className="guidance-checklist" role="list">{procedure.steps.map((step, index) => <li key={index}>
        <label><input type="checkbox" autoComplete="off" checked={checkedSteps.includes(index)} onChange={event => {
          const checked = event.target.checked
          setCheckedSteps(previous => checked ? [...previous, index] : previous.filter(item => item !== index))
        }} /><span aria-hidden="true">{index + 1}.</span><span>{step}</span></label>
      </li>)}</ol>
    </section>
    <section className="card">
      <h2>Documentos y soportes sugeridos</h2>
      <ul>{procedure.documentsAndForms.map((item, index) => <li key={index}>
        <strong>{item.name}</strong><p>{item.status}</p>
        {item.downloadUrl && <External url={item.downloadUrl} label="Abrir soporte externo" />}
      </li>)}</ul>
      <div className="actions">
        <Link className="button-secondary button" to={path('/documentos') + '?categoria=' + category}><FolderOpen size={17} aria-hidden="true" />Ver en Documentos</Link>
        {category === 'calidad' && <>
          <Link className="button-secondary button" to={path('/historial')}><BookOpen size={17} aria-hidden="true" />Consultar bitácora</Link>
          <Link className="button-secondary button" to={path('/informes')}>Consultar informes internos</Link>
        </>}
      </div>
    </section>
    <section className="card">
      <h2>Fundamento y fuentes</h2>
      <p>{procedure.articleAndPage} · {procedure.sourcePage}</p>
      <p>Corte de revisión del catálogo · {dateLabel(guidance.reviewDate)}</p>
      <ul className="parameter-list">{procedure.sourceReferences.map(id => {
        const source = guidance.sources.find(item => item.id === id)!
        const urls = [...new Set([source.independentUrl, ...source.verifiedUrls].filter((url): url is string => !!url))]
        return <li key={id}>
          <strong>{source.title}</strong><span>{source.issuingEntity}</span>
          <span>{source.independentReviewStatus === 'relevant_sections_checked' ? 'Apartados revisados de forma independiente' : 'Revisión independiente pendiente'}
            {source.independentReviewDate && ' · ' + dateLabel(source.independentReviewDate)}</span>
          {source.independentReference && <p>{source.independentReference}</p>}
          {urls.map((url, index) => <External key={url} url={url} label={'Abrir fuente externa ' + (index + 1)} />)}
        </li>
      })}</ul>
    </section>
    <section className="card">
      <h2>Preparar actividad</h2>
      <p>{procedure.xieIntegration.calendar.suggestedReminderType}.</p>
      {online && scope ? <Link className="button" to={path('/obligaciones') + '?guia=' + procedure.id}>
        <CalendarPlus size={17} aria-hidden="true" />Preparar actividad manual
      </Link> : <p>{online ? 'Abre un espacio de organización para preparar una actividad.' : 'La creación de actividades requiere conexión.'}</p>}
    </section>
  </>
}
