import React from 'react';
import type { StaffProfile } from '@lichessreview/review-core';
import type { ActiveSection, ActiveTab } from './pluginsTypes';

export interface PluginsNavProps {
  activeSection: ActiveSection;
  activeTab: ActiveTab;
  regularPluginCount: number;
  staffProfile: StaffProfile | null;
  goPlugins: (tab: ActiveTab) => void;
  setActiveSection: (section: ActiveSection) => void;
}

/** Left-hand navigation between the plugin tabs, Themes, Settings, Report and the staff panel. */
export const PluginsNav: React.FC<PluginsNavProps> = ({
  activeSection,
  activeTab,
  regularPluginCount,
  staffProfile,
  goPlugins,
  setActiveSection,
}) => (
  <nav className="pl-subnav" aria-label="Outpost Navigation">
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'installed' ? 'active' : ''}`}
      onClick={() => goPlugins('installed')}
    >
      <span>Installed Plugins</span>
      <span className="pl-subnav-count">{regularPluginCount}</span>
    </button>
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'directory' ? 'active' : ''}`}
      onClick={() => goPlugins('directory')}
    >
      <span>Plugin Browser</span>
    </button>
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'plugins' && activeTab === 'submit' ? 'active' : ''}`}
      onClick={() => goPlugins('submit')}
    >
      <span>Create / Submit</span>
    </button>
    <div className="pl-subnav-sep" />
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'themes' ? 'active' : ''}`}
      onClick={() => setActiveSection('themes')}
    >
      <span>Themes</span>
    </button>
    <div className="pl-subnav-sep" />
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'settings' ? 'active' : ''}`}
      onClick={() => setActiveSection('settings')}
    >
      <span>Client Settings</span>
    </button>
    <button
      type="button"
      className={`pl-subnav-item ${activeSection === 'report' ? 'active' : ''}`}
      onClick={() => setActiveSection('report')}
    >
      <span>Report Issue</span>
    </button>
    {staffProfile && staffProfile.role !== 'user' && (
      <>
        <div className="pl-subnav-sep" />
        <button
          type="button"
          className={`pl-subnav-item ${activeSection === 'staff' ? 'active' : ''}`}
          onClick={() => setActiveSection('staff')}
        >
          <span>{staffProfile.role === 'helper' ? 'Helper Reports' : 'Staff Panel'}</span>
          <span className="pl-subnav-count">{staffProfile.role.toUpperCase()}</span>
        </button>
      </>
    )}
  </nav>
);
