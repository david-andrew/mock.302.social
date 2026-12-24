// SPDX-License-Identifier: AGPL-3.0-only
// Search the same links people use with scripts off. The query stays in
// this field, outside the URL, profile and troubleshooting report.
const search = document.querySelector('.guideFind')
const field = search.querySelector('input')
const results = search.querySelector('nav')
const status = search.querySelector('[role=status]')
const common = document.querySelector('.guideStart')

const words = (value) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const topics = [...document.querySelectorAll('#contents a')].map((link) => ({
  link,
  labels: words(link.textContent),
  hints: words(link.dataset.find || ''),
}))
const filler = new Set('a an and do how i is it my on the to with'.split(' '))
function score({ labels, hints }, query) {
  let weight = 0
  for (const term of query) {
    const matches = (word) => word.startsWith(term) || (term.length > 3 && term === word + 's')
    if (labels.some(matches)) weight += 2
    else if (hints.some(matches)) weight++
    else return 0
  }
  return weight
}

function find() {
  const query = words(field.value).filter((term) => !filler.has(term))
  results.replaceChildren()
  status.textContent = ''
  results.hidden = true
  common.hidden = false
  if (!query.length) return
  const matches = topics
    .map((topic) => ({ ...topic, rank: score(topic, query) }))
    .filter(({ rank }) => rank)
    .sort((a, b) => b.rank - a.rank)
  if (!matches.length) {
    status.textContent = 'No matching topics. Try fewer words or browse below.'
    return
  }
  common.hidden = true
  results.hidden = false
  status.textContent = matches.length === 1 ? '1 topic' : matches.length + ' topics'
  results.append(...matches.map(({ link }) => link.cloneNode(true)))
}

field.addEventListener('input', find)
field.addEventListener('keydown', (event) => {
  if (event.isComposing) return
  if (event.key === 'Escape' && field.value) {
    event.preventDefault()
    field.value = ''
    find()
  }
  if (event.key === 'Enter' && results.childElementCount === 1) {
    event.preventDefault()
    results.firstElementChild.click()
  }
})
search.hidden = false
find()

// Fragment navigation already reveals a closed details in supporting browsers.
// Do the same for a direct link opened in an older installed app.
function reveal() {
  const target = document.getElementById(location.hash.slice(1))
  const folded = target?.closest('details:not([open])')
  if (folded) {
    folded.open = true
    target.scrollIntoView()
  }
}
window.addEventListener('hashchange', reveal)
reveal()
