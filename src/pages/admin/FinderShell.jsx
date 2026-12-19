import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { BookOpen } from 'lucide-react'
import { BriefcaseBusiness, Files, PlayCircle, ListChecks, Database, ChartColumn, LogOut, PanelLeft, ChevronRight, X } from 'lucide-react'
import { LINKS } from '../../components/ResearchNav'
import { supabase } from '../../lib/supabase'
import '@fontsource-variable/inter/wght.css'
import './RoleFinder.css'

const icons = {
  Vocabulary: BookOpen,
  'Role Finder': BriefcaseBusiness, Resumes: Files, Run: PlayCircle,
  Review: ListChecks, Data: Database, Results: ChartColumn,
}

export default function FinderShell({children}) {
  const active = useLocation().pathname.replace(/\/$/, '')
  const [collapsed,setCollapsed] = useState(false)
  const [open,setOpen] = useState(false)

  function toggle() {
    if (window.matchMedia('(max-width: 900px)').matches) setOpen(!open)
    else setCollapsed(!collapsed)
  }

  return <div className={'rf-shell'+(collapsed?' rf-compact':'')+(open?' rf-open':'')}
    onKeyDown={e=>{if(e.key==='Escape') setOpen(false)}}>
    {open && <button className="rf-shade" aria-label="Close navigation" onClick={()=>setOpen(false)}/>}
    <aside id="finder-navigation" className="rf-sidebar">
      <div className="rf-brand"><b>R</b><div>Rensume<small>Research</small></div>
        <button className="rf-close" aria-label="Close sidebar" onClick={()=>setOpen(false)}><X/></button>
      </div>
      <nav aria-label="Research">
        {LINKS.map(({path,label},i)=>{
          const Icon = icons[label]
          return <div key={path}>
            {(i===0 || i===2) && <div className="rf-nav-group">{i===0?'Workspace':'Research'}</div>}
            <NavLink end to={path} title={label} aria-label={label} onClick={()=>setOpen(false)}>
              <Icon/><span>{label}</span>
            </NavLink>
          </div>
        })}
      </nav>
      <button className="rf-signout" title="Sign out" aria-label="Sign out" onClick={()=>supabase.auth.signOut()}>
        <LogOut/><span>Sign out</span>
      </button>
    </aside>
    <div className="rf-body">
      <div className="rf-bar">
        <button aria-label="Toggle navigation" aria-controls="finder-navigation" onClick={toggle}><PanelLeft/></button>
        <span>Workspace</span><ChevronRight/><b>{LINKS.find(link=>link.path===active)?.label}</b>
        <small>Admin</small>
      </div>
      {children}
    </div>
  </div>
}
