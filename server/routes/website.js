// The website builder's editor API (W1: the switch only). Every route here is for accounts with the
// "Edit the website" switch (and admins). Pages, drafts and publishing arrive in later steps.
import { Router } from 'express';
import { requireSiteEditor } from '../auth.js';

export default function websiteRoutes() {
  const r = Router();

  // What the Website page asks first. W1 has no site data yet, so it only confirms the person's access;
  // later steps add the page list and publish state here.
  r.get('/site/status', requireSiteEditor, (_req, res) => {
    res.json({ built: false });
  });

  return r;
}
