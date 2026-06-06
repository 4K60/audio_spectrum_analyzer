// ==========================================
// 1. Analyzer
// ==========================================
const start_btn = document.getElementById('start_btn');
const audio_file_analyzer = document.getElementById('audio_file_analyzer');
const min_freq_input = document.getElementById('min_freq');
const max_freq_input = document.getElementById('max_freq');
const num_bins_input = document.getElementById('num_bins');
const min_db_input = document.getElementById('min_db');
const status_box = document.getElementById('status_box');

start_btn.addEventListener('click', async () => {
    if (!audio_file_analyzer.files.length) {
        alert('오디오 파일을 선택해 주세요.');
        return;
    }

    const audio_file = audio_file_analyzer.files[0];
    const min_freq = parseFloat(min_freq_input.value);
    let max_freq = parseFloat(max_freq_input.value);
    const num_bins = parseInt(num_bins_input.value);
    const min_db = parseFloat(min_db_input.value); 
    const max_db = 0; 

    if (min_freq >= max_freq) {
        alert('최대 주파수는 최소 주파수보다 커야 합니다.');
        return;
    }

    start_btn.disabled = true;
    status_box.style.display = 'block';
    status_box.innerText = '오디오 파일을 디코딩하고 있습니다...';
    status_box.style.backgroundColor = '#fff9db';
    status_box.style.color = '#d9480f';

    try {
        const array_buffer = await audio_file.arrayBuffer();
        const audio_ctx = new (window.AudioContext || window.webkitAudioContext)();
        const audio_buffer = await audio_ctx.decodeAudioData(array_buffer);

        const sample_rate = audio_buffer.sampleRate;
        const nyquist_freq = sample_rate / 2;
        
        max_freq = Math.min(max_freq, nyquist_freq);

        const offline_ctx = new OfflineAudioContext(1, audio_buffer.length, sample_rate);
        const audio_source = offline_ctx.createBufferSource();
        audio_source.buffer = audio_buffer;

        const audio_analyser = offline_ctx.createAnalyser();
        audio_analyser.fftSize = 4096;
        audio_analyser.smoothingTimeConstant = 0.0;

        audio_source.connect(audio_analyser);
        audio_analyser.connect(offline_ctx.destination);
        audio_source.start(0);

        const frames_per_second = 60;
        const time_step = 1 / frames_per_second; 
        const audio_duration = audio_buffer.duration;
        const fft_bin_width = nyquist_freq / audio_analyser.frequencyBinCount;
        const user_bin_width = (max_freq - min_freq) / num_bins;

        const analysis_results = [];
        
        status_box.innerText = '1/60초 단위로 오디오 데시벨(dB)을 연산 중입니다...';

        const process_frame = (current_time) => {
            if (current_time >= audio_duration) return;

            offline_ctx.suspend(current_time).then(() => {
                const frequency_data = new Float32Array(audio_analyser.frequencyBinCount);
                audio_analyser.getFloatFrequencyData(frequency_data); 

                const data_row = []; 
                
                for (let i = 0; i < num_bins; i++) {
                    const start_hz = min_freq + i * user_bin_width;
                    const end_hz = start_hz + user_bin_width;

                    let start_bin = Math.floor(start_hz / fft_bin_width);
                    let end_bin = Math.floor(end_hz / fft_bin_width);

                    start_bin = Math.max(0, Math.min(start_bin, audio_analyser.frequencyBinCount - 1));
                    end_bin = Math.max(0, Math.min(end_bin, audio_analyser.frequencyBinCount - 1));

                    let db_sum = 0;
                    let bin_count = 0;
                    
                    if (start_bin === end_bin) {
                        db_sum = frequency_data[start_bin];
                        bin_count = 1;
                    } else {
                        for (let j = start_bin; j <= end_bin; j++) {
                            db_sum += frequency_data[j];
                            bin_count++;
                        }
                    }

                    const avg_db = bin_count > 0 ? (db_sum / bin_count) : min_db;
                    
                    let normalized_value = (avg_db - min_db) / (max_db - min_db);
                    if (normalized_value < 0) normalized_value = 0;
                    if (normalized_value > 1) normalized_value = 1;

                    const int_value = Math.round(normalized_value * 1000);
                    data_row.push(int_value); 
                }
                
                analysis_results.push(data_row.join(','));

                process_frame(current_time + time_step);
                offline_ctx.resume();
            });
        };

        process_frame(time_step);

        offline_ctx.startRendering().then(() => {
            status_box.innerText = '분석 완료! .csv 파일을 다운로드합니다.';
            status_box.style.backgroundColor = '#d4edda';
            status_box.style.color = '#155724';

            const csv_blob = new Blob(["\uFEFF" + analysis_results.join('\n')], { type: 'text/csv;charset=utf-8;' });
            const download_url = URL.createObjectURL(csv_blob);
            
            const download_link = document.createElement("a");
            download_link.setAttribute("href", download_url);
            download_link.setAttribute("download", `spectrum_data_${audio_file.name}.csv`);
            document.body.appendChild(download_link);
            download_link.click();
            download_link.remove();
            
            URL.revokeObjectURL(download_url);
            start_btn.disabled = false;
        });

    } catch (error) {
        console.error(error);
        status_box.innerText = '오류 발생: ' + error.message;
        status_box.style.backgroundColor = '#f8d7da';
        status_box.style.color = '#721c24';
        start_btn.disabled = false;
    }
});


// ==========================================
// 2. Visualizer
// ==========================================
const csv_input = document.getElementById('csv_file');
const audio_input = document.getElementById('audio_file_visualizer');
const audio_player = document.getElementById('audio_player');
const visualizer_canvas = document.getElementById('visualizer_canvas');
const canvas_context = visualizer_canvas.getContext('2d');
const status_text = document.getElementById('status_text');

const from_slider = document.getElementById('from_slider');
const to_slider = document.getElementById('to_slider');
const start_label = document.getElementById('start_label');
const end_label = document.getElementById('end_label');

let spectrum_data = [];
let animation_id = null;
let is_csv_loaded = false;
let is_audio_loaded = false;
let total_bins = 0; 

csv_input.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        const text = event.target.result;
        const lines = text.trim().split('\n');
        
        spectrum_data = [];
        if (lines.length === 0) return;

        const first_line_cells = lines[0].split(',');
        const has_header = first_line_cells.some(cell => isNaN(cell.trim()) || cell.includes('Hz'));
        const start_index = has_header ? 1 : 0;

        for (let i = start_index; i < lines.length; i++) {
            if (lines[i].trim() === '') continue;
            spectrum_data.push(lines[i].split(',').map(Number));
        }
        
        if (spectrum_data.length > 0) {
            total_bins = spectrum_data[0].length;
            from_slider.max = total_bins;
            to_slider.max = total_bins;
            from_slider.value = 1;         
            to_slider.value = total_bins;   
            
            from_slider.disabled = false;
            to_slider.disabled = false;
            
            update_slider_labels();
        }

        is_csv_loaded = true;
        update_status();
    };
    reader.readAsText(file, 'UTF-8');
});

audio_input.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    audio_player.src = URL.createObjectURL(file);
    is_audio_loaded = true;
    update_status();
});

function update_status() {
    if (is_csv_loaded && is_audio_loaded) {
        status_text.style.color = '#27ae60';
        status_text.innerText = `준비 완료! 재생 버튼을 누르세요.`;
    } else if (is_csv_loaded) {
        status_text.style.color = '#3498db';
        status_text.innerText = `오디오 파일을 업로드해 주세요.`;
    } else if (is_audio_loaded) {
        status_text.style.color = '#e74c3c';
        status_text.innerText = '.csv 파일을 업로드해 주세요.';
    }
}

function update_slider_labels() {
    start_label.innerText = from_slider.value;
    end_label.innerText = to_slider.value;
    if (audio_player.paused && is_csv_loaded) {
        draw_spectrum();
    }
}

from_slider.addEventListener('input', () => {
    if (parseInt(from_slider.value) >= parseInt(to_slider.value)) {
        from_slider.value = parseInt(to_slider.value) - 1;
    }
    update_slider_labels();
});

to_slider.addEventListener('input', () => {
    if (parseInt(to_slider.value) <= parseInt(from_slider.value)) {
        to_slider.value = parseInt(from_slider.value) + 1;
    }
    update_slider_labels();
});

function draw_spectrum() {
    canvas_context.clearRect(0, 0, visualizer_canvas.width, visualizer_canvas.height);

    if (spectrum_data.length > 0) {
        const current_playback_time = audio_player.currentTime;
        let frame_index = Math.floor(current_playback_time * 60);

        if (frame_index < spectrum_data.length) {
            const current_frame_data = spectrum_data[frame_index];
            
            const start_idx = parseInt(from_slider.value) - 1; 
            const end_idx = parseInt(to_slider.value) - 1;
            
            const visible_bins = end_idx - start_idx + 1;
            const bar_width = visualizer_canvas.width / visible_bins; 

            for (let i = start_idx; i <= end_idx; i++) {
                const raw_value = current_frame_data[i]; 
                const scaled_value = raw_value / 1000.0; 
                
                const bar_height = scaled_value * visualizer_canvas.height;
                const hue_value = (i / total_bins) * 280; 
                canvas_context.fillStyle = `hsl(${hue_value}, 100%, 60%)`;

                const x_position = (i - start_idx) * bar_width;
                canvas_context.fillRect(x_position, visualizer_canvas.height - bar_height, bar_width - 1, bar_height);
            }
        }
    }
    
    if (!audio_player.paused) {
        animation_id = requestAnimationFrame(draw_spectrum);
    }
}

audio_player.addEventListener('play', () => {
    if (!is_csv_loaded) {
        alert('먼저 .csv 파일을 업로드해 주세요!');
        audio_player.pause();
        return;
    }
    if (!animation_id) {
        draw_spectrum();
    }
});

audio_player.addEventListener('pause', () => {
    if (animation_id) {
        cancelAnimationFrame(animation_id);
        animation_id = null;
    }
});

audio_player.addEventListener('seeked', () => {
    if (audio_player.paused && is_csv_loaded) {
        draw_spectrum(); 
    }
});