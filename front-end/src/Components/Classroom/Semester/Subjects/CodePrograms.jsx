import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';

const apiUrl = import.meta.env.VITE_API_URL;

// C programs a teacher shared under this subject. Students can read them,
// copy them, or open them straight in the Playground to run.
const CodePrograms = ({ subjectId }) => {
	const navigate = useNavigate();
	const [codes, setCodes] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');
	const [expandedId, setExpandedId] = useState(null);
	const [copiedId, setCopiedId] = useState(null);
	const [openTopics, setOpenTopics] = useState(() => new Set());

	useEffect(() => {
		const fetchCodes = async () => {
			setLoading(true);
			setError('');
			try {
				const res = await axios.get(`${apiUrl}/subjects/${subjectId}/codes`, { withCredentials: true });
				setCodes(res.data);
			} catch (err) {
				setError('Failed to load C programs.');
			} finally {
				setLoading(false);
			}
		};
		if (subjectId) fetchCodes();
	}, [subjectId]);

	const handleCopy = async (snippet) => {
		try {
			await navigator.clipboard.writeText(snippet.code);
			setCopiedId(snippet._id);
			setTimeout(() => setCopiedId((id) => (id === snippet._id ? null : id)), 1500);
		} catch {
			// Clipboard can be unavailable (e.g. insecure context); ignore.
		}
	};

	if (loading) return null;
	if (error) return <p className="text-center text-red-500 font-sans mt-12">{error}</p>;
	if (codes.length === 0) return null;

	const toggleTopic = (topic) =>
		setOpenTopics((prev) => {
			const next = new Set(prev);
			if (next.has(topic)) next.delete(topic);
			else next.add(topic);
			return next;
		});

	const renderSnippet = (snippet) => (
		<div key={snippet._id} className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 font-sans">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<h3 className="text-lg font-bold text-gray-800">{snippet.title}</h3>
					{snippet.description && snippet.description !== snippet.topic && (
						<p className="text-sm text-gray-500">{snippet.description}</p>
					)}
				</div>
				<div className="flex gap-2 flex-wrap">
					<button
						onClick={() => setExpandedId(expandedId === snippet._id ? null : snippet._id)}
						className="bg-brand-50 text-brand-600 hover:bg-brand-500 hover:text-white transition-colors duration-200 font-semibold py-1.5 px-3 rounded-full text-sm"
					>
						{expandedId === snippet._id ? 'Hide Code' : 'View Code'}
					</button>
					<button
						onClick={() => handleCopy(snippet)}
						className="bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors duration-200 font-semibold py-1.5 px-3 rounded-full text-sm"
					>
						{copiedId === snippet._id ? 'Copied!' : 'Copy'}
					</button>
					<button
						onClick={() => navigate('/playground', { state: { language: 'c', code: snippet.code } })}
						className="bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:from-brand-700 hover:to-brand-600 transition-all font-semibold py-1.5 px-3 rounded-full text-sm"
					>
						Run in Playground ▶
					</button>
				</div>
			</div>
			{expandedId === snippet._id && (
				<pre className="mt-4 bg-gray-900 text-gray-100 text-sm rounded-lg p-4 overflow-x-auto text-left"><code>{snippet.code}</code></pre>
			)}
		</div>
	);

	// Group by topic, keeping topics in the order their first program appears
	// (programs come sorted by upload order). Untopicked ones go last.
	const OTHER = 'Other Programs';
	const groups = [];
	const byTopic = new Map();
	for (const snippet of codes) {
		const topic = (snippet.topic || '').trim() || OTHER;
		if (!byTopic.has(topic)) {
			const group = { topic, items: [] };
			byTopic.set(topic, group);
			if (topic !== OTHER) groups.push(group);
		}
		byTopic.get(topic).items.push(snippet);
	}
	if (byTopic.has(OTHER)) groups.push(byTopic.get(OTHER));
	const hasTopics = groups.some((g) => g.topic !== OTHER);

	return (
		<div className="mt-16">
			<h2 className="text-2xl font-bold text-gray-800 mb-6 font-sans">
				C Programs <span className="text-base font-normal text-gray-500">({codes.length})</span>
			</h2>
			{!hasTopics ? (
				<div className="flex flex-col gap-4">{codes.map(renderSnippet)}</div>
			) : (
				<div className="flex flex-col gap-3">
					{groups.map(({ topic, items }, index) => {
						const isOpen = openTopics.has(topic);
						return (
							<div key={topic} className="rounded-xl border border-gray-200 bg-gray-50 font-sans">
								<button
									onClick={() => toggleTopic(topic)}
									aria-expanded={isOpen}
									className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-gray-100 rounded-xl transition-colors"
								>
									<span className="flex items-center gap-3 min-w-0">
										{topic !== OTHER && (
											<span className="shrink-0 w-8 h-8 rounded-full bg-brand-500 text-white text-sm font-bold flex items-center justify-center">
												{index + 1}
											</span>
										)}
										<span className="text-lg font-bold text-gray-800 truncate">{topic}</span>
									</span>
									<span className="flex items-center gap-3 shrink-0 text-gray-500">
										<span className="text-sm">{items.length} {items.length === 1 ? 'program' : 'programs'}</span>
										<span className={`transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}>▶</span>
									</span>
								</button>
								{isOpen && <div className="flex flex-col gap-4 px-4 pb-4">{items.map(renderSnippet)}</div>}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};

export default CodePrograms;
