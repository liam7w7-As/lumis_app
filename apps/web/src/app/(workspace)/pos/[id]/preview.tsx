import { useLocalSearchParams } from 'expo-router';
import { DocumentPreview } from '../../../../components/DocumentPreview';
export default function Preview(){const {id,type}=useLocalSearchParams<{id:string;type?:string}>();return <DocumentPreview key={id+type} kind="sale" id={Number(id)} delivery={type==='delivery'}/>;}
